const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const http = require('http');
const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');
const { io: client } = require(require.resolve('socket.io-client', { paths: [path.resolve(__dirname, '../../frontend')] }));
const User = require('../models/User');
const Role = require('../models/Role');
const PermissionRegistry = require('../models/PermissionRegistry');
const { buildRegistryFromWorkbook } = require('../services/rbacRegistryService');
const { issueSessionToken } = require('../utils/authSession');
const { configureSocketSecurity } = require('../services/socketSecurity');
const uri = process.env.SOCKET_TEST_MONGODB_URI;

// DESTRUCTIVE: the cleanup hook drops only a verified dedicated database on the
// explicitly identified, local disposable replica set, never a normal URI.
test('real Socket.IO wiring authenticates, isolates rooms, and revokes sessions', { skip: !uri, timeout: 60000 }, async (t) => {
  const parsed = new URL(uri);
  if (parsed.protocol !== 'mongodb:' || parsed.host !== '127.0.0.1:37197' || parsed.pathname !== '/codex-rbac-socket-test' || parsed.searchParams.get('replicaSet') !== 'codexRbacValidation') throw Error('Refusing unsafe socket-test URI');
  await mongoose.connect(uri);
  const admin = mongoose.connection.db.admin();
  const status = await admin.serverStatus();
  const opts = (await admin.command({ getCmdLineOpts: 1 })).parsed;
  if (status.pid !== Number(process.env.MAKER_CHECKER_EXPECTED_MONGOD_PID) || opts.replication?.replSet !== 'codexRbacValidation' || path.resolve(opts.storage?.dbPath || '').toLowerCase() !== path.resolve(__dirname, '../../.tmp-rbac-repl-37197').toLowerCase()) {
    await mongoose.disconnect(); throw Error('Disposable socket-test instance mismatch');
  }
  t.after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  const priorSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'isolated-socket-test-secret';
  t.after(() => { if (priorSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = priorSecret; });
  const registry = buildRegistryFromWorkbook();
  await PermissionRegistry.create({ ...registry, active: true });
  await Role.create(registry.roles.map((role) => ({ ...role, active: true, registryVersion: registry.version, sourceChecksum: registry.source.checksum })));
  const [superUser, adminUser, engineer, other, inactive, deleted, canonicalAdmin, canonicalEngineer] = await User.create([
    ['Super Admin', 'super'], ['Admin', 'admin'], ['Engineer', 'engineer'], ['Engineer', 'other'], ['Engineer', 'inactive'], ['Engineer', 'deleted'],
    ['admin', 'canonical-admin'], ['engineer', 'canonical-engineer'],
  ].map(([role, name]) => ({ name, role, email: `${name}@example.test`, password: 'test-password', phoneNum: '123', isWork: name !== 'inactive', userDeleted: name === 'deleted' })));
  const app = express(); app.use(express.json());
  const server = http.createServer(app); const io = new Server(server);
  const security = configureSocketSecurity(io, { revalidateIntervalMs: 5000 });
  app.set('socketSecurity', security);
  app.use('/api/auth', require('../routes/auth'));
  app.use('/api/users', require('../routes/users'));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const clients = new Set();
  t.after(async () => { for (const socket of clients) socket.disconnect(); await new Promise((resolve) => io.close(resolve)); });
  const connect = (auth) => new Promise((resolve, reject) => {
    const socket = client(base, { auth, transports: ['websocket'], reconnection: false, forceNew: true, timeout: 3000 }); clients.add(socket);
    socket.presenceEvents = []; socket.on('userOnline', (data) => socket.presenceEvents.push(data));
    socket.once('connect', () => resolve(socket)); socket.once('connect_error', (error) => { socket.close(); reject(error); });
  });
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const waitFor = async (predicate, timeout = 5000) => {
    const deadline = Date.now() + timeout;
    while (!predicate()) {
      if (Date.now() >= deadline) throw Error('Timed out waiting for expected Socket.IO event');
      await delay(25);
    }
  };
  const token = (user) => issueSessionToken(user);
  const request = async (method, route, bearer, body) => fetch(`${base}${route}`, { method, headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });

  await t.test('canonical sessions retain own-room and privileged-room semantics', async () => {
    const adminSocket = await connect({ token: token(canonicalAdmin), role: 'Super Admin', userId: String(superUser._id) });
    const engineerSocket = await connect({ token: token(canonicalEngineer), role: 'Super Admin', userId: String(superUser._id) });
    const adminServer = io.sockets.sockets.get(adminSocket.id), engineerServer = io.sockets.sockets.get(engineerSocket.id);
    assert.ok(adminServer.rooms.has('role:Admin'));
    assert.ok(engineerServer.rooms.has(`user:${canonicalEngineer._id}`));
    assert.equal(engineerServer.rooms.has('role:Super Admin'), false);
    adminSocket.disconnect(); engineerSocket.disconnect();
  });

  await t.test('missing, malformed, forged, expired, tampered and inactive identities fail handshake', async () => {
    const valid = token(engineer);
    const unknown = await User.create({ name: 'unknown', role: 'Engineer', email: 'unknown@example.test', password: 'test-password', phoneNum: '1' });
    const unknownToken = token(unknown); await User.collection.updateOne({ _id: unknown._id }, { $set: { role: 'Super Admin forged' } });
    const invalid = [undefined, 'bad', jwt.sign({ id: String(engineer._id), sv: 0 }, 'wrong-secret', { expiresIn: '1h' }), jwt.sign({ id: String(engineer._id), sv: 0 }, process.env.JWT_SECRET, { expiresIn: -1 }), jwt.sign({ id: String(engineer._id), sv: 0 }, process.env.JWT_SECRET, { expiresIn: '1h', algorithm: 'HS384' }), `${valid.slice(0, -4)}xxxx`, token(inactive), token(deleted), unknownToken, jwt.sign({ id: String(new mongoose.Types.ObjectId()), sv: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' }), jwt.sign({ id: String(engineer._id), sv: 99 }, process.env.JWT_SECRET, { expiresIn: '1h' })];
    for (const candidate of invalid) await assert.rejects(connect({ token: candidate, role: 'Super Admin', userId: String(superUser._id) }), /Authentication required/);
  });

  await t.test('claimed identity, role and arbitrary join or identity events cannot change room membership', async () => {
    const socket = await connect({ token: token(engineer), role: 'Super Admin', userId: String(superUser._id), permissions: ['user_management:view'] });
    const serverSocket = io.sockets.sockets.get(socket.id);
    assert.ok(serverSocket.rooms.has(`user:${engineer._id}`));
    for (const room of [`user:${superUser._id}`, 'role:Super Admin', 'role:Admin', 'arbitrary']) assert.equal(serverSocket.rooms.has(room), false);
    socket.emit('join', `user:${superUser._id}`); socket.emit('join-room', 'role:Super Admin'); socket.emit('identify', { role: 'Super Admin', userId: String(superUser._id) }); socket.emit('join', 'arbitrary');
    await delay(100);
    for (const room of [`user:${superUser._id}`, 'role:Super Admin', 'role:Admin', 'arbitrary']) assert.equal(serverSocket.rooms.has(room), false);
    const protectedEvents = []; socket.on('private-test', (data) => protectedEvents.push(data));
    io.to(`user:${superUser._id}`).emit('private-test', 'private'); io.to('role:Super Admin').emit('private-test', 'admin');
    await delay(50); assert.deepEqual(protectedEvents, []);
    const received = []; socket.on('userOnline', (data) => received.push(data));
    const privateAdmin = await connect({ token: token(adminUser) });
    await delay(250);
    assert.equal(received.some((data) => !Array.isArray(data) && data.userId === String(adminUser._id)), false);
    privateAdmin.disconnect(); socket.disconnect();
  });

  await t.test('authorized admins receive presence; non-admins receive only their own snapshot', async () => {
    const administrator = await connect({ token: token(adminUser) });
    const events = []; administrator.on('userOnline', (data) => events.push(data));
    const ordinary = await connect({ token: token(other) });
    await waitFor(() => events.some((data) => !Array.isArray(data) && data.userId === String(other._id) && data.socketCount === 1));
    await waitFor(() => ordinary.presenceEvents.some((data) => Array.isArray(data)));
    assert.ok(events.some((data) => !Array.isArray(data) && data.userId === String(other._id) && data.socketCount === 1));
    assert.ok(ordinary.presenceEvents.some((data) => Array.isArray(data) && data.length === 1 && data[0].userId === String(other._id)));
    ordinary.disconnect(); await waitFor(() => events.some((data) => !Array.isArray(data) && data.userId === String(other._id) && data.socketCount === 0));
    assert.ok(events.some((data) => !Array.isArray(data) && data.userId === String(other._id) && data.socketCount === 0));
    administrator.disconnect();
  });

  await t.test('logout immediately disconnects existing sockets and denies reconnect with revoked token', async () => {
    const current = await User.findById(engineer._id); const bearer = token(current); const socket = await connect({ token: bearer });
    const disconnected = new Promise((resolve) => socket.once('disconnect', resolve));
    assert.equal((await request('POST', '/api/auth/logout', bearer)).status, 200);
    await disconnected; await assert.rejects(connect({ token: bearer }), /Authentication required/);
  });

  await t.test('legacy GET logout requires a session and revokes it instead of returning misleading success', async () => {
    const current = await User.findById(other._id); const bearer = token(current); const socket = await connect({ token: bearer });
    const missing = await fetch(`${base}/api/auth/logout`); assert.equal(missing.status, 401);
    const disconnected = new Promise((resolve) => socket.once('disconnect', resolve));
    assert.equal((await request('GET', '/api/auth/logout', bearer)).status, 200);
    await disconnected; await assert.rejects(connect({ token: bearer }), /Authentication required/);
  });

  await t.test('role change, deactivation, deletion and password reset invalidate active sessions', async () => {
    const superToken = token(superUser);
    for (const [action, body] of [['role', { role: 'Coordinator' }], ['deactivate', { isWork: false }], ['delete', null], ['reset', null]]) {
      const target = await User.create({ name: `target-${action}`, email: `${action}@example.test`, password: 'test-password', phoneNum: '1', role: 'Engineer' });
      const bearer = token(target); const socket = await connect({ token: bearer });
      const disconnected = new Promise((resolve) => socket.once('disconnect', resolve));
      let response;
      if (action === 'reset') {
        const raw = 'isolated-reset-token';
        target.resetPasswordTokenHash = require('crypto').createHash('sha256').update(raw).digest('hex');
        target.resetPasswordExpiresAt = new Date(Date.now() + 60000); await target.save();
        response = await request('POST', `/api/auth/reset-password/${target._id}/${raw}`, bearer, { password: 'new-test-password' });
      } else response = await request(action === 'delete' ? 'DELETE' : 'PUT', `/api/users/${target._id}`, superToken, body);
      assert.equal(response.status, 200, action); await disconnected;
      await assert.rejects(connect({ token: bearer }), /Authentication required/);
    }
  });

  await t.test('out-of-band session invalidation disconnects before a subsequent protected presence update', async () => {
    const current = await User.findById(adminUser._id); const socket = await connect({ token: token(current) });
    const disconnected = new Promise((resolve) => socket.once('disconnect', resolve));
    await User.updateOne({ _id: adminUser._id }, { $inc: { sessionVersion: 1 } });
    const newPresence = []; socket.on('userOnline', (data) => newPresence.push(data));
    const trigger = await connect({ token: token(superUser) });
    await disconnected; assert.equal(socket.connected, false);
    assert.equal(newPresence.some((data) => !Array.isArray(data) && data.userId === String(superUser._id)), false);
    trigger.disconnect();
  });

  await t.test('an expired connected token cannot continue using events', async () => {
    const current = await User.findById(engineer._id);
    const bearer = jwt.sign({ id: String(current._id), sv: current.sessionVersion }, process.env.JWT_SECRET, { expiresIn: 1 });
    const socket = await connect({ token: bearer });
    const disconnected = new Promise((resolve) => socket.once('disconnect', resolve));
    await delay(1200); socket.emit('join', 'role:Super Admin'); await disconnected;
    await assert.rejects(connect({ token: bearer }), /Authentication required/);
  });

  await t.test('presence fails closed when the permission registry is unavailable', async () => {
    await PermissionRegistry.updateOne({ version: registry.version }, { $set: { active: false } });
    try {
      const administrator = await connect({ token: token(superUser) });
      await waitFor(() => administrator.presenceEvents.some((data) => Array.isArray(data)));
      const snapshot = administrator.presenceEvents.find((data) => Array.isArray(data));
      assert.deepEqual(snapshot.map((row) => row.userId), [String(superUser._id)]);
      const events = []; administrator.on('userOnline', (data) => events.push(data));
      const current = await User.findById(engineer._id); const ordinary = await connect({ token: token(current) });
      await delay(300);
      assert.equal(events.some((data) => !Array.isArray(data) && data.userId === String(engineer._id)), false);
      ordinary.disconnect(); administrator.disconnect();
    } finally { await PermissionRegistry.updateOne({ version: registry.version }, { $set: { active: true } }); }
  });
});
