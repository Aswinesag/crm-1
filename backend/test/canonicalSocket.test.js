// Real local sockets, with every database model method replaced by a stub.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const path = require('node:path');
const { Server } = require('socket.io');
const { io: connectClient } = require(require.resolve('socket.io-client', { paths: [path.resolve(__dirname, '../../frontend')] }));
const User = require('../models/User');
const Role = require('../models/Role');
const PermissionRegistry = require('../models/PermissionRegistry');
const { buildRegistryFromWorkbook } = require('../services/rbacRegistryService');
const { issueSessionToken } = require('../utils/authSession');
const { configureSocketSecurity } = require('../services/socketSecurity');

test('canonical sockets use verified identities, registry, room restrictions and session revocation', async (t) => {
  const previousSecret = process.env.JWT_SECRET; process.env.JWT_SECRET = 'canonical-socket-unit-test';
  const registry = { ...buildRegistryFromWorkbook(), active: true };
  let available = true;
  const users = new Map([
    ['507f1f77bcf86cd799439011', { _id: '507f1f77bcf86cd799439011', role: 'admin', isWork: true, userDeleted: false, sessionVersion: 0 }],
    ['507f1f77bcf86cd799439012', { _id: '507f1f77bcf86cd799439012', role: 'engineer', isWork: true, userDeleted: false, sessionVersion: 0 }],
    ['507f1f77bcf86cd799439013', { _id: '507f1f77bcf86cd799439013', role: 'Super Admin', isWork: true, userDeleted: false, sessionVersion: 0 }],
  ]);
  t.mock.method(User, 'findById', (id) => ({ select: async () => users.get(String(id)) || null }));
  t.mock.method(PermissionRegistry, 'findOne', async () => available ? registry : null);
  t.mock.method(Role, 'findOne', async ({ key }) => ({ ...registry.roles.find((role) => role.key === key), active: true, registryVersion: registry.version, sourceChecksum: registry.source.checksum }));
  const server = http.createServer(); const io = new Server(server);
  const security = configureSocketSecurity(io, { revalidateIntervalMs: 30 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`; const clients = [];
  const connect = (user, extra = {}) => new Promise((resolve, reject) => {
    const socket = connectClient(base, { auth: { token: issueSessionToken(user), ...extra }, transports: ['websocket'], reconnection: false, forceNew: true, timeout: 2000 });
    clients.push(socket); socket.once('connect', () => resolve(socket)); socket.once('connect_error', reject);
  });
  const disconnected = (socket) => new Promise((resolve, reject) => { if (!socket.connected) return resolve(); const timer = setTimeout(() => reject(new Error('disconnect timeout')), 5000); socket.once('disconnect', () => { clearTimeout(timer); resolve(); }); });
  try {
    const admin = users.get('507f1f77bcf86cd799439011'); const engineer = users.get('507f1f77bcf86cd799439012');
    const adminSocket = await connect(admin); const presence = []; adminSocket.on('userOnline', (data) => presence.push(data));
    const forgedToken = jwt.sign({ id: engineer._id, sv: 0, role: 'super_admin' }, process.env.JWT_SECRET, { expiresIn: '1h' });
    const engineerSocket = await connect(engineer, { token: forgedToken, role: 'super_admin', userId: admin._id });
    const adminServer = io.sockets.sockets.get(adminSocket.id); const engineerServer = io.sockets.sockets.get(engineerSocket.id);
    assert.ok(adminServer.rooms.has('role:Admin')); assert.ok(adminServer.rooms.has(`user:${admin._id}`));
    assert.ok(engineerServer.rooms.has(`user:${engineer._id}`)); assert.equal(engineerServer.rooms.has('role:Super Admin'), false);
    engineerSocket.emit('join', 'role:Super Admin');
    await new Promise((resolve) => setTimeout(resolve, 80)); assert.equal(engineerServer.rooms.has('role:Super Admin'), false);
    assert.ok(presence.some((event) => event?.userId === engineer._id));
    const supersocket = await connect(users.get('507f1f77bcf86cd799439013'));
    assert.ok(io.sockets.sockets.get(supersocket.id).rooms.has('role:Super Admin'));
    let closed = disconnected(engineerSocket); engineer.sessionVersion += 1; await closed;
    for (const mutate of [
      (value) => { value.role = 'coordinator'; },
      (value) => { value.isWork = false; },
      (value) => { value.userDeleted = true; },
    ]) {
      Object.assign(engineer, { role: 'engineer', isWork: true, userDeleted: false });
      const socket = await connect(engineer); closed = disconnected(socket); mutate(engineer); await closed;
    }
    closed = disconnected(adminSocket); security.revokeUser(admin._id); await closed;
    closed = disconnected(supersocket); available = false;
    await assert.rejects(connect(users.get('507f1f77bcf86cd799439013')), /Authentication required/);
    await closed;
  } finally {
    for (const socket of clients) socket.disconnect();
    await new Promise((resolve) => io.close(resolve));
    if (previousSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previousSecret;
  }
});
