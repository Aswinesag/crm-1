// Synthetic-only, destructive isolated test. No .env or application URI.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const mongoose = require('mongoose');
const express = require('express');
const { Server } = require('socket.io');
const { io: connect } = require(require.resolve('socket.io-client', { paths: [path.resolve(__dirname, '../../frontend')] }));
const User = require('../models/User');
const Role = require('../models/Role');
const PermissionRegistry = require('../models/PermissionRegistry');
const Ticket = require('../models/Ticket');
const TicketAttachment = require('../models/TicketAttachment');
const Lead = require('../models/Lead');
const Warehouse = require('../models/Warehouse');
const WarehouseMembership = require('../models/WarehouseMembership');
const InventoryBalance = require('../models/InventoryBalance');
const RawMaterial = require('../models/RawMaterial');
const Vendor = require('../models/Vendor');
const PurchaseOrder = require('../models/PurchaseOrder');
const Category = require('../models/Category');
const Unit = require('../models/Unit');
const { buildRegistryFromWorkbook, ROLES, MODULES, ACTIONS, getPermissionDecision } = require('../services/rbacRegistryService');
const { configureSocketSecurity } = require('../services/socketSecurity');

const EXPECTED_URI = 'mongodb://127.0.0.1:39284/codex-rbac14-lifecycle-test?replicaSet=codexRbac14Lifecycle';
const EXPECTED_DIR = path.resolve(__dirname, '../../.tmp-rbac14-lifecycle-39284').toLowerCase();
const validateTarget = (uri, pid) => {
  if (uri !== EXPECTED_URI || !Number.isSafeInteger(pid) || pid <= 0) throw new Error('Refusing non-disposable target');
  const parsed = new URL(uri);
  if (parsed.host !== '127.0.0.1:39284' || parsed.pathname !== '/codex-rbac14-lifecycle-test' || parsed.searchParams.get('replicaSet') !== 'codexRbac14Lifecycle') throw new Error('Refusing non-disposable URI');
};

test('exact disposable URI and PID guard', () => {
  for (const uri of [undefined, '', 'mongodb://localhost:39284/codex-rbac14-lifecycle-test?replicaSet=codexRbac14Lifecycle', 'mongodb://127.0.0.1:39284/development?replicaSet=codexRbac14Lifecycle', `${EXPECTED_URI}&other=1`]) assert.throws(() => validateTarget(uri, 1), /Refusing/);
  assert.throws(() => validateTarget(EXPECTED_URI, 0), /Refusing/);
});

test('real HTTP account lifecycle and socket isolation for all canonical roles', async (t) => {
  const uri = process.env.RBAC14_LIFECYCLE_URI; const pid = Number(process.env.RBAC14_LIFECYCLE_PID); validateTarget(uri, pid);
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 8000 });
  let verified = false; let server; let io; const sockets = [];
  const oldJwt = process.env.JWT_SECRET; process.env.JWT_SECRET = 'rbac14-disposable-synthetic-test-only';
  t.after(async () => { try { sockets.forEach((socket) => socket.disconnect()); if (io) await new Promise((resolve) => io.close(resolve)); else if (server) await new Promise((resolve) => server.close(resolve)); if (verified && mongoose.connection.name === 'codex-rbac14-lifecycle-test') await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); if (oldJwt === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = oldJwt; } });
  const dbAdmin = mongoose.connection.db.admin(); const status = await dbAdmin.serverStatus(); const options = (await dbAdmin.command({ getCmdLineOpts: 1 })).parsed; const hello = await dbAdmin.command({ hello: 1 });
  if (status.pid !== pid || options.net?.port !== 39284 || options.replication?.replSet !== 'codexRbac14Lifecycle' || path.resolve(options.storage?.dbPath || '').toLowerCase() !== EXPECTED_DIR || hello.setName !== 'codexRbac14Lifecycle' || !hello.isWritablePrimary || mongoose.connection.name !== 'codex-rbac14-lifecycle-test') throw new Error('Refusing: process identity mismatch');
  assert.equal((await mongoose.connection.db.listCollections({}, { nameOnly: true }).toArray()).length, 0); verified = true;

  const registry = { ...buildRegistryFromWorkbook(), active: true };
  await PermissionRegistry.create(registry);
  await Role.insertMany(registry.roles.map((role) => ({ ...role, active: true, registryVersion: registry.version, sourceChecksum: registry.source.checksum })));
  const admin = await User.create({ name: 'Synthetic Administrator', email: 'root@example.test', password: 'FixturePassword123', phoneNum: '000', role: 'super_admin' });
  const app = express(); app.use(express.json());
  app.use('/uploads', require('../middleware/unownedUploads'));
  app.use('/api/auth', require('../routes/auth')); app.use('/api/users', require('../routes/users'));
  app.use('/api/leads', require('../routes/leads')); app.use('/api/tickets', require('../routes/tickets'));
  app.use('/api/warehouses', require('../routes/warehouseRoutes'));
  app.use('/api/inventory', require('../routes/inventoryRoutes'));
  app.use('/api/purchase-orders', require('../routes/purchaseOrderRoutes'));
  app.use('/api/invoices', require('../routes/invoiceRoutes'));
  app.use('/api/reports', require('../routes/reports'));
  app.use('/api/product-settings', require('../routes/productSettingRoutes'));
  app.use('/api', require('../routes/productMasterRoutes'));
  server = http.createServer(app); io = new Server(server); const socketSecurity = configureSocketSecurity(io, { revalidateIntervalMs: 15000 }); app.set('socketSecurity', socketSecurity);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve)); const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (route, { token, method = 'GET', body } = {}) => { const res = await fetch(`${base}${route}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: res.status, body: await res.json() }; };
  const login = async (email) => request('/api/auth/login', { method: 'POST', body: { email, password: 'FixturePassword123' } });
  const rootLogin = await login(admin.email); assert.equal(rootLogin.status, 200); const root = rootLogin.body.token;
  const adminSnapshot = await request('/api/auth/permissions', { token: root }); assert.equal(adminSnapshot.body.data.assignableRoles.length, 14);
  assert.deepEqual(new Set(adminSnapshot.body.data.assignableRoles), new Set(ROLES.map((role) => role.key)));
  const created = [];
  for (const role of ROLES) {
    const email = `${role.key}@example.test`;
    const result = await request('/api/users', { token: root, method: 'POST', body: { name: `Synthetic ${role.key}`, email, password: 'FixturePassword123', phoneNum: '000', role: role.key } });
    assert.equal(result.status, 201, `${role.key} creation`); assert.equal(result.body.data.role, role.key);
    const persisted = await User.findById(result.body.data._id); assert.equal(persisted.role, role.key);
    const session = await login(email); assert.equal(session.status, 200, `${role.key} login`); const token = session.body.token;
    const snapshot = await request('/api/auth/permissions', { token }); assert.equal(snapshot.status, 200, `${role.key} snapshot`);
    assert.equal(snapshot.body.data.role.key, role.key);
    assert.equal(snapshot.body.data.accessProfile, ['super_admin', 'admin', 'coordinator', 'engineer'].includes(role.key) ? 'established' : 'personal');
    const decisions = new Map(snapshot.body.data.permissions.map((row) => [row.moduleKey, row.decisions]));
    for (const module of MODULES) for (const action of ACTIONS) assert.equal(decisions.get(module.key)[action.key], getPermissionDecision(registry, role.key, module.key, action.key), `${role.key}/${module.key}/${action.key}`);
    const socket = await new Promise((resolve, reject) => { const client = connect(base, { auth: { token, userId: String(admin._id), role: 'super_admin' }, transports: ['websocket'], reconnection: false, forceNew: true, timeout: 4000 }); sockets.push(client); client.once('connect', () => resolve(client)); client.once('connect_error', reject); });
    const serverSocket = io.sockets.sockets.get(socket.id); assert.ok(serverSocket.rooms.has(`user:${persisted._id}`));
    if (!['super_admin', 'admin'].includes(role.key)) { assert.equal(serverSocket.rooms.has('role:Super Admin'), false); assert.equal(serverSocket.rooms.has(`user:${admin._id}`), false); }
    created.push({ role: role.key, user: persisted, token, socket });
  }
  assert.equal(created.length, 14);

  const sales = created.find((item) => item.role === 'sales_executive'); const manager = created.find((item) => item.role === 'manager');
  const coordinator = created.find((item) => item.role === 'coordinator');
  const inventory = created.find((item) => item.role === 'inventory_store_manager');
  const firstWarehouse = await Warehouse.create({ warehouseCode: 'TEST-A', warehouseName: 'Synthetic A', location: 'test', contactNumber: 'private' });
  const secondWarehouse = await Warehouse.create({ warehouseCode: 'TEST-B', warehouseName: 'Synthetic B', location: 'test', contactNumber: 'private' });
  const category = await Category.create({ name: 'Visible category' }); const hiddenCategory = await Category.create({ name: 'Hidden category' });
  const unit = await Unit.create({ name: 'Fixture unit' });
  const item = await RawMaterial.create({ materialCode: 'SYNTHETIC', materialName: 'Fixture material', category: category._id, unit: unit._id, costPrice: 991, reorderLevel: 3 });
  const hiddenItem = await RawMaterial.create({ materialCode: 'HIDDEN', materialName: 'Hidden material', category: hiddenCategory._id, unit: unit._id, costPrice: 777 });
  await InventoryBalance.create([{ itemType: 'RawMaterial', item: item._id, warehouse: firstWarehouse._id, quantity: 4 }, { itemType: 'RawMaterial', item: item._id, warehouse: secondWarehouse._id, quantity: 900 }]);
  await InventoryBalance.create({ itemType: 'RawMaterial', item: hiddenItem._id, warehouse: secondWarehouse._id, quantity: 3 });
  for (const actor of created) {
    const stock = await request('/api/inventory', { token: actor.token });
    if (['admin', 'super_admin'].includes(actor.role)) { assert.equal(stock.status, 200, actor.role); assert.equal(stock.body.totalRecords, 3); }
    else if (['engineer', 'coordinator'].includes(actor.role)) assert.equal(stock.status, 403, actor.role);
    else { assert.equal(stock.status, 200, actor.role); assert.equal(stock.body.totalRecords, 0, actor.role); }
    const reference = await request('/api/raw-materials', { token: actor.token });
    assert.equal(reference.status, 200, `${actor.role} product reference`);
    assert.equal(reference.body.totalRecords, ['admin', 'super_admin'].includes(actor.role) ? 2 : 0, actor.role);
    const setting = await request('/api/product-settings/categories', { token: actor.token });
    assert.equal(setting.status, 200, `${actor.role} category reference`);
    assert.equal(setting.body.totalRecords, ['admin', 'super_admin'].includes(actor.role) ? 2 : 0, actor.role);
  }
  await mongoose.connection.db.collection('inventorybalances').insertOne({ itemType: 'RawMaterial', item: item._id, warehouse: [firstWarehouse._id], quantity: 9000 });
  const warehousePath = `/api/warehouses/${firstWarehouse._id}/members/${inventory.user._id}`;
  assert.deepEqual((await request('/api/warehouses', { token: inventory.token })).body.data, []);
  assert.equal((await request(warehousePath, { token: inventory.token, method: 'PUT', body: {} })).status, 403);
  assert.equal((await request(`/api/warehouses/${firstWarehouse._id}/members/${admin._id}`, { token: root, method: 'PUT', body: {} })).status, 403);
  assert.equal((await request(warehousePath, { token: root, method: 'PUT', body: { isWork: true } })).status, 400);
  const grant = await request(warehousePath, { token: root, method: 'PUT', body: {} }); assert.equal(grant.status, 200); assert.equal(grant.body.changed, true);
  assert.equal((await request('/api/auth/me', { token: inventory.token })).status, 401);
  let inventoryLogin = await login(inventory.user.email); assert.equal(inventoryLogin.status, 200); let inventoryToken = inventoryLogin.body.token;
  const references = await request('/api/raw-materials', { token: inventoryToken }); assert.equal(references.status, 200); assert.deepEqual(references.body.data.map((row) => row._id), [String(item._id)]); assert.equal(references.body.data[0].costPrice, undefined);
  const categories = await request('/api/product-settings/categories', { token: inventoryToken }); assert.equal(categories.status, 200); assert.deepEqual(categories.body.data.map((row) => row._id), [String(category._id)]);
  assert.equal((await request('/api/product-settings/units', { token: inventoryToken })).body.data[0]._id, String(unit._id));
  assert.equal((await request('/api/raw-materials', { token: sales.token })).body.totalRecords, 0);
  assert.equal((await request('/api/raw-materials?search=Hidden', { token: inventoryToken })).body.totalRecords, 0);
  assert.equal((await request('/api/raw-materials?warehouse=forged', { token: inventoryToken })).status, 400);
  for (const role of ['Coordinator', 'Engineer']) {
    const legacy = await User.create({ name: `Fixture legacy ${role}`, email: `legacy-${role.toLowerCase()}@example.test`, password: 'FixturePassword123', phoneNum: '000', role });
    assert.equal((await request(`/api/warehouses/${firstWarehouse._id}/members/${legacy._id}`, { token: root, method: 'PUT', body: {} })).status, 200);
    const legacyLogin = await login(legacy.email); assert.equal(legacyLogin.status, 200);
    const legacyResult = await request('/api/raw-materials', { token: legacyLogin.body.token }); assert.equal(legacyResult.status, 200); assert.deepEqual(legacyResult.body.data.map((row) => row._id), [String(item._id)]);
    assert.equal(legacyResult.body.data[0].costPrice, undefined);
  }
  assert.equal((await request(`/api/raw-materials/${hiddenItem._id}`, { token: inventoryToken })).status, 403);
  assert.equal((await request('/api/raw-materials', { token: inventoryToken, method: 'POST', body: { materialCode: 'FORGED' } })).status, 403);
  assert.equal((await request('/api/product-settings/categories', { token: inventoryToken, method: 'POST', body: { name: 'FORGED' } })).status, 403);
  const scopedWarehouses = await request('/api/warehouses', { token: inventoryToken }); assert.equal(scopedWarehouses.status, 200);
  assert.deepEqual(scopedWarehouses.body.data.map((row) => row._id), [String(firstWarehouse._id)]); assert.equal(scopedWarehouses.body.data[0].contactNumber, undefined);
  assert.equal((await request(`/api/warehouses/${firstWarehouse._id}`, { token: inventoryToken })).status, 200);
  assert.equal((await request(`/api/warehouses/${secondWarehouse._id}`, { token: inventoryToken })).status, 404);
  assert.equal((await request(`/api/warehouses/${firstWarehouse._id}`, { token: inventoryToken, method: 'PUT', body: { warehouseName: 'forged' } })).status, 403);
  const scopedStock = await request('/api/inventory', { token: inventoryToken });
  assert.equal(scopedStock.status, 200); assert.equal(scopedStock.body.totalRecords, 1); assert.equal(scopedStock.body.data[0].quantity, 4); assert.equal(scopedStock.body.data[0].item.costPrice, undefined); assert.equal(scopedStock.body.data[0].warehouse.contactNumber, undefined);
  assert.equal((await request(`/api/inventory?warehouse=${secondWarehouse._id}`, { token: inventoryToken })).body.totalRecords, 0);
  assert.equal((await request('/api/inventory?warehouse=not-an-id', { token: inventoryToken })).status, 400);
  assert.equal((await request(`/api/inventory?warehouse=${firstWarehouse._id}&warehouse=${secondWarehouse._id}`, { token: inventoryToken })).status, 400);
  assert.equal((await request('/api/inventory?user=forged', { token: inventoryToken })).status, 400);
  assert.equal((await request('/api/inventory/transfer', { token: inventoryToken, method: 'POST', body: { sourceWarehouse: String(firstWarehouse._id), destinationWarehouse: String(secondWarehouse._id) } })).status, 400);
  const repeatedGrant = await request(warehousePath, { token: root, method: 'PUT', body: {} }); assert.equal(repeatedGrant.body.changed, false);
  assert.equal((await request('/api/auth/me', { token: inventoryToken })).status, 200);
  const revoke = await request(warehousePath, { token: root, method: 'DELETE' }); assert.equal(revoke.status, 200); assert.equal(revoke.body.changed, true);
  assert.equal((await request('/api/auth/me', { token: inventoryToken })).status, 401);
  inventoryLogin = await login(inventory.user.email); inventoryToken = inventoryLogin.body.token;
  assert.equal((await request('/api/raw-materials', { token: inventoryToken })).body.totalRecords, 0);
  assert.equal((await request('/api/product-settings/categories', { token: inventoryToken })).body.totalRecords, 0);
  assert.deepEqual((await request('/api/warehouses', { token: inventoryToken })).body.data, []);
  assert.equal((await request('/api/inventory', { token: inventoryToken })).body.totalRecords, 0);
  assert.equal((await request(`/api/warehouses/${firstWarehouse._id}`, { token: inventoryToken })).status, 404);
  let arrivals = 0; let releasePair; const pairGate = new Promise((resolve) => { releasePair = resolve; });
  const pairTimer = setTimeout(releasePair, 10000);
  const originalWarehouseLock = Warehouse.findOneAndUpdate;
  Warehouse.findOneAndUpdate = async function (...args) { if (args[1]?.$inc?.__v) { arrivals++; if (arrivals === 2) releasePair(); if (arrivals <= 2) await pairGate; } return originalWarehouseLock.apply(this, args); };
  let pair;
  try { pair = await Promise.all([request(warehousePath, { token: root, method: 'PUT', body: {} }), request(warehousePath, { token: root, method: 'PUT', body: {} })]); }
  finally { clearTimeout(pairTimer); Warehouse.findOneAndUpdate = originalWarehouseLock; }
  assert.ok(arrivals >= 2); assert.deepEqual(pair.map((result) => result.status), [200, 200]); assert.deepEqual(pair.map((result) => result.body.changed).sort(), [false, true]);
  assert.equal(await WarehouseMembership.countDocuments({ user: inventory.user._id, warehouse: firstWarehouse._id }), 1);
  assert.equal((await request(warehousePath, { token: root, method: 'DELETE' })).body.changed, true);
  const priorVersion = (await Warehouse.findById(firstWarehouse._id)).__v;
  let reachedWarehouse; const waitingWarehouse = new Promise((resolve) => { reachedWarehouse = resolve; }); let releaseWarehouse; const warehouseGate = new Promise((resolve) => { releaseWarehouse = resolve; });
  const priorUserLock = User.findOneAndUpdate; let firstWarehouseLock = true;
  User.findOneAndUpdate = async function (...args) { if (firstWarehouseLock && args[1]?.$inc?.assignmentGuardVersion) { firstWarehouseLock = false; reachedWarehouse(); await warehouseGate; } return priorUserLock.apply(this, args); };
  let pendingGrant;
  try { pendingGrant = request(warehousePath, { token: root, method: 'PUT', body: {} }); await waitingWarehouse; await User.updateOne({ _id: inventory.user._id }, { $set: { isWork: false } }); }
  finally { releaseWarehouse(); }
  try { assert.equal((await pendingGrant).status, 404); } finally { User.findOneAndUpdate = priorUserLock; }
  assert.equal(await WarehouseMembership.countDocuments({ user: inventory.user._id }), 0);
  assert.equal((await Warehouse.findById(firstWarehouse._id)).__v, priorVersion, 'failed grant rolled back warehouse guard');
  assert.equal((await request(warehousePath, { token: root, method: 'PUT', body: {} })).status, 404);
  const own = await Ticket.create({ user: sales.user._id, title: 'Own synthetic', description: 'fixture', category: 'test' });
  const foreign = await Ticket.create({ user: coordinator.user._id, title: 'Other synthetic', description: 'fixture', category: 'test' });
  const tickets = await request('/api/tickets', { token: sales.token }); assert.equal(tickets.status, 200);
  assert.deepEqual(tickets.body.data.map((ticket) => ticket._id), [String(own._id)]);
  assert.equal((await request(`/api/tickets/${foreign._id}`, { token: sales.token, method: 'PUT', body: { status: 'closed' } })).status, 403); // workbook denies edit
  assert.equal((await request('/api/invoices', { token: sales.token })).status, 403);
  assert.equal((await request('/api/users', { token: manager.token, method: 'POST', body: { role: 'super_admin' } })).status, 403);
  assert.deepEqual((await request('/api/auth/permissions', { token: manager.token })).body.data.assignableRoles, []);
  assert.equal((await request('/api/leads/upload-Leads', { token: sales.token, method: 'POST', body: {} })).status, 403);
  assert.equal((await request('/api/leads/send-quotation/507f1f77bcf86cd799439011', { token: sales.token, method: 'POST', body: {} })).status, 403);
  const makeLead = (owner, suffix) => ({ firstName: 'Synthetic', lastName: suffix, name: `Synthetic ${suffix}`, company: 'Fixture', email: `${suffix}@example.test`, phone: '000', country: 'IN', state: 'test', city: 'test', address: 'test', createdBy: 'fixture', coordinator_id: owner });
  const mine = await Lead.create(makeLead(sales.user._id, 'own')); const theirs = await Lead.create(makeLead(coordinator.user._id, 'foreign'));
  const salesLeads = await request('/api/leads', { token: sales.token }); assert.equal(salesLeads.status, 200); assert.deepEqual(salesLeads.body.data.map((lead) => lead._id), [String(mine._id)]);
  const managerLeads = await request('/api/leads', { token: manager.token }); assert.equal(managerLeads.status, 200); assert.equal(managerLeads.body.data.length, 2);
  // Both export formats require both view and export grants, and the same
  // Lead scope must apply before serialization for all canonical roles.
  for (const actor of created.filter((entry) => entry.role !== 'inventory_store_manager')) {
    const preview = await request('/api/reports/preview', { token: actor.token, method: 'POST', body: { reportType: 'leads-only' } });
    assert.equal(preview.status, 200, `${actor.role} report preview`);
    const expected = ['admin', 'super_admin', 'manager'].includes(actor.role) ? 2 : ['sales_executive', 'coordinator'].includes(actor.role) ? 1 : 0;
    assert.equal(preview.body.data.summary.totalLeads, expected, actor.role);
  }
  const binaryReport = (format, token) => fetch(`${base}/api/reports/download/${format}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ reportType: 'leads-only' }) });
  const sheet = await binaryReport('excel', sales.token); assert.equal(sheet.status, 200);
  const workbook = new (require('exceljs').Workbook)(); await workbook.xlsx.load(Buffer.from(await sheet.arrayBuffer()));
  const names = []; workbook.getWorksheet('Leads').eachRow((row, index) => { if (index > 1) names.push(row.getCell(1).value); });
  assert.deepEqual(names, ['Synthetic own']);
  const pdf = await binaryReport('pdf', sales.token); assert.equal(pdf.status, 200); assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
  let reportToken = manager.token; let reportVersion = 0;
  for (const [moduleKey, actionKey] of [['reports', 'view'], ['leads', 'view'], ['reports', 'export'], ['leads', 'export']]) {
    const update = (value) => request('/api/auth/permissions/config/update', { token: root, method: 'POST', body: { expectedVersion: reportVersion++, roleKey: 'manager', changes: [{ moduleKey, actionKey, value }] } });
    assert.equal((await update(false)).status, 200);
    assert.equal((await binaryReport('pdf', reportToken)).status, 401);
    reportToken = (await login(manager.user.email)).body.token;
    for (const format of ['pdf', 'excel']) assert.equal((await binaryReport(format, reportToken)).status, 403, `${moduleKey}:${actionKey} ${format}`);
    assert.equal((await update(true)).status, 200);
    assert.equal((await binaryReport('excel', reportToken)).status, 401);
    reportToken = (await login(manager.user.email)).body.token;
    assert.equal((await binaryReport('pdf', reportToken)).status, 200);
  }
  await Lead.updateOne({ _id: mine._id }, { $set: { price: 1234, quoteMessage: 'Private commercial terms', selectedCompany: 'FLOQ' } });
  const quotationOverride = (value) => request('/api/auth/permissions/config/update', { token: root, method: 'POST', body: { expectedVersion: reportVersion++, roleKey: 'sales_executive', changes: [{ moduleKey: 'quotations', actionKey: 'view', value }] } });
  assert.equal((await quotationOverride(false)).status, 200);
  assert.equal((await request('/api/leads', { token: sales.token })).status, 401);
  sales.token = (await login(sales.user.email)).body.token;
  const noQuotation = (lead) => { assert.equal(lead.price, undefined); assert.equal(lead.quoteMessage, undefined); assert.equal(lead.selectedCompany, undefined); };
  const redactedList = await request('/api/leads', { token: sales.token }); assert.equal(redactedList.status, 200); noQuotation(redactedList.body.data[0]);
  const redactedCompany = await request('/api/leads/company/Fixture', { token: sales.token }); assert.equal(redactedCompany.status, 200); noQuotation(redactedCompany.body.data[0]);
  const editedLead = await request(`/api/leads/${mine._id}`, { token: sales.token, method: 'PUT', body: { description: 'Scoped edit' } }); assert.equal(editedLead.status, 200); noQuotation(editedLead.body.data);
  const notedLead = await request(`/api/leads/${mine._id}/notes`, { token: sales.token, method: 'POST', body: { text: 'Scoped note' } }); assert.equal(notedLead.status, 200); noQuotation(notedLead.body.data);
  const stillStored = await Lead.findById(mine._id).lean(); assert.equal(stillStored.price, 1234); assert.equal(stillStored.quoteMessage, 'Private commercial terms');
  assert.equal((await quotationOverride(true)).status, 200);
  assert.equal((await request('/api/leads', { token: sales.token })).status, 401);
  sales.token = (await login(sales.user.email)).body.token;
  const restoredLead = await request('/api/leads', { token: sales.token }); assert.equal(restoredLead.status, 200); assert.equal(restoredLead.body.data[0].price, 1234);
  const quoteEditOverride = (value) => request('/api/auth/permissions/config/update', { token: root, method: 'POST', body: { expectedVersion: reportVersion++, roleKey: 'sales_executive', changes: [{ moduleKey: 'quotations', actionKey: 'edit', value }] } });
  assert.equal((await quoteEditOverride(false)).status, 200);
  assert.equal((await request('/api/leads', { token: sales.token })).status, 401);
  sales.token = (await login(sales.user.email)).body.token;
  assert.equal((await request(`/api/leads/${mine._id}`, { token: sales.token, method: 'PUT', body: { selectedCompany: 'SMIE' } })).status, 403);
  assert.equal((await Lead.findById(mine._id)).selectedCompany, 'FLOQ');
  assert.equal((await quoteEditOverride(true)).status, 200);
  sales.token = (await login(sales.user.email)).body.token;
  // Product mutations return full master data. Both its own view and the
  // related category/unit view are independently required for all variants.
  const legacyAdmin = await User.create({ name: 'Synthetic legacy admin', email: 'legacy-admin-master@example.test', password: 'FixturePassword123', phoneNum: '000', role: 'Admin' });
  const masterFixtures = [
    { path: 'products', body: { productCode: 'GATE-P', productName: 'Gate product', productType: 'Finished Product', category: String(category._id), unit: String(unit._id) } },
    { path: 'raw-materials', body: { materialCode: 'GATE-R', materialName: 'Gate raw', category: String(category._id), unit: String(unit._id) } },
    { path: 'components', body: { componentCode: 'GATE-C', componentName: 'Gate component', category: String(category._id), unit: String(unit._id) } },
  ];
  for (const fixture of masterFixtures) {
    const result = await request(`/api/${fixture.path}`, { token: root, method: 'POST', body: fixture.body });
    assert.equal(result.status, 201, fixture.path); fixture.id = result.body.data._id;
  }
  const settingFixtures = [
    { path: 'categories', body: { name: 'Gate category' } },
    { path: 'subcategories', body: { name: 'Gate subcategory', category: String(category._id) } },
    { path: 'brands', body: { name: 'Gate brand' } },
    { path: 'units', body: { name: 'Gate unit', shortName: 'GU' } },
    { path: 'hsn-codes', body: { hsnCode: '996699', gstPercentage: 12 } },
  ];
  for (const fixture of settingFixtures) {
    const result = await request(`/api/product-settings/${fixture.path}`, { token: root, method: 'POST', body: fixture.body });
    assert.equal(result.status, 201, fixture.path); fixture.id = result.body.data._id;
  }
  let canonicalAdminToken = created.find((entry) => entry.role === 'admin').token;
  let legacyAdminToken = (await login(legacyAdmin.email)).body.token;
  for (const moduleKey of ['products', 'product_categories']) {
    const override = (value) => request('/api/auth/permissions/config/update', { token: root, method: 'POST', body: { expectedVersion: reportVersion++, roleKey: 'admin', changes: [{ moduleKey, actionKey: 'view', value }] } });
    assert.equal((await override(false)).status, 200);
    assert.equal((await request(`/api/${masterFixtures[0].path}`, { token: canonicalAdminToken, method: 'POST', body: masterFixtures[0].body })).status, 401);
    assert.equal((await request(`/api/${masterFixtures[0].path}`, { token: legacyAdminToken, method: 'POST', body: masterFixtures[0].body })).status, 401);
    canonicalAdminToken = (await login('admin@example.test')).body.token;
    legacyAdminToken = (await login(legacyAdmin.email)).body.token;
    for (const token of [canonicalAdminToken, legacyAdminToken]) for (const fixture of masterFixtures) {
      for (const [method, suffix, body] of [['POST', '', fixture.body], ['PUT', `/${fixture.id}`, fixture.body], ['DELETE', `/${fixture.id}`, undefined], ['PATCH', `/${fixture.id}/status`, { status: 'Inactive' }]]) {
        assert.equal((await request(`/api/${fixture.path}${suffix}`, { token, method, body })).status, 403, `${moduleKey} ${fixture.path} ${method}`);
      }
      const stillActive = await request(`/api/${fixture.path}/${fixture.id}`, { token: root }); assert.equal(stillActive.body.data.status, 'Active');
    }
    if (moduleKey === 'product_categories') for (const token of [canonicalAdminToken, legacyAdminToken]) for (const fixture of settingFixtures) {
      for (const [method, suffix, body] of [['POST', '', fixture.body], ['PUT', `/${fixture.id}`, fixture.body], ['DELETE', `/${fixture.id}`, undefined]]) {
        assert.equal((await request(`/api/product-settings/${fixture.path}${suffix}`, { token, method, body })).status, 403, `${fixture.path} ${method}`);
      }
      assert.equal((await request(`/api/product-settings/${fixture.path}/${fixture.id}`, { token: root })).status, 200);
    }
    assert.equal((await override(true)).status, 200);
    assert.equal((await request(`/api/${masterFixtures[0].path}/${masterFixtures[0].id}`, { token: canonicalAdminToken })).status, 401);
    canonicalAdminToken = (await login('admin@example.test')).body.token;
    legacyAdminToken = (await login(legacyAdmin.email)).body.token;
    for (const fixture of masterFixtures) assert.equal((await request(`/api/${fixture.path}/${fixture.id}/status`, { token: canonicalAdminToken, method: 'PATCH', body: { status: 'Active' } })).status, 200);
  }
  for (const fixture of masterFixtures) {
    assert.equal((await request(`/api/${fixture.path}/${fixture.id}`, { token: legacyAdminToken, method: 'PUT', body: fixture.body })).status, 200);
    assert.equal((await request(`/api/${fixture.path}/${fixture.id}`, { token: canonicalAdminToken, method: 'DELETE' })).status, 200);
    assert.equal((await request(`/api/${fixture.path}/${fixture.id}/status`, { token: legacyAdminToken, method: 'PATCH', body: { status: 'Active' } })).status, 200);
  }
  for (const fixture of settingFixtures) {
    assert.equal((await request(`/api/product-settings/${fixture.path}/${fixture.id}`, { token: legacyAdminToken, method: 'PUT', body: fixture.body })).status, 200);
    assert.equal((await request(`/api/product-settings/${fixture.path}/${fixture.id}`, { token: canonicalAdminToken, method: 'DELETE' })).status, 200);
  }
  for (const actor of created.filter((entry) => !['admin', 'super_admin', 'inventory_store_manager'].includes(entry.role))) {
    const fixture = masterFixtures[0];
    assert.equal((await request(`/api/${fixture.path}/${fixture.id}/status`, { token: actor.role === 'sales_executive' ? sales.token : actor.role === 'manager' ? reportToken : actor.token, method: 'PATCH', body: { status: 'Inactive' } })).status, 403, actor.role);
  }
  const directVendor = await Vendor.create({ vendorCode: 'DIRECT-GATE', vendorName: 'Synthetic direct vendor', email: 'vendor@example.test' });
  const directLine = { itemType: 'RawMaterial', item: String(item._id), quantity: 1 };
  const directBody = { poNumber: 'DIRECT-GATE-PO', vendorId: String(directVendor._id), warehouseId: String(firstWarehouse._id), items: [directLine] };
  const poCount = await PurchaseOrder.countDocuments();
  for (const field of ['_id', 'sourcePR', 'sourcePRLine', 'sourceRFQ', 'sourceRFQLine', 'sourceQuotation', 'receivedQuantity']) {
    const forged = { ...directBody, items: [{ ...directLine, [field]: field === 'receivedQuantity' ? 1 : String(new mongoose.Types.ObjectId()) }] };
    assert.equal((await request('/api/purchase-orders', { token: root, method: 'POST', body: forged })).status, 400, field);
  }
  for (const badLine of [{ ...directLine, itemType: 'constructor' }, { ...directLine, item: [String(item._id)] }, { ...directLine, item: String(new mongoose.Types.ObjectId()) }]) assert.equal((await request('/api/purchase-orders', { token: root, method: 'POST', body: { ...directBody, items: [badLine] } })).status, 400);
  assert.equal(await PurchaseOrder.countDocuments(), poCount);
  const direct = await request('/api/purchase-orders', { token: root, method: 'POST', body: { ...directBody, status: 'APPROVED', sourceRFQ: String(new mongoose.Types.ObjectId()) } });
  assert.equal(direct.status, 201); assert.equal(direct.body.data.status, 'DRAFT'); assert.equal(direct.body.data.sourceRFQ, null); assert.equal(direct.body.data.items[0].receivedQuantity, 0);
  assert.equal((await request(`/api/leads/${theirs._id}`, { token: sales.token, method: 'PUT', body: { name: 'forged' } })).status, 404);
  assert.equal((await Lead.findById(theirs._id)).name, 'Synthetic foreign');
  const support = created.find((item) => item.role === 'ticket_support_product_developer');
  assert.equal((await request(`/api/tickets/${foreign._id}`, { token: support.token })).status, 404);
  assert.equal((await request(`/api/tickets/${foreign._id}`, { token: support.token, method: 'PUT', body: { status: 'closed' } })).status, 404);
  assert.equal((await Ticket.findById(foreign._id)).status, 'active');
  const agents = await request('/api/tickets/agents', { token: root }); assert.equal(agents.status, 200);
  assert.ok(agents.body.data.some((agent) => agent._id === String(support.user._id)));
  assert.ok(agents.body.data.every((agent) => Object.keys(agent).every((key) => ['_id', 'name'].includes(key))));
  assert.equal((await request('/api/tickets/agents', { token: sales.token })).status, 403);
  assert.equal((await request(`/api/tickets/${foreign._id}/assignment`, { token: root, method: 'PUT', body: { agentId: String(sales.user._id) } })).status, 404);
  assert.equal((await request(`/api/tickets/${foreign._id}/assignment`, { token: root, method: 'PUT', body: { agentId: String(support.user._id), user: String(sales.user._id) } })).status, 400);
  const assigned = await request(`/api/tickets/${foreign._id}/assignment`, { token: root, method: 'PUT', body: { agentId: String(support.user._id) } }); assert.equal(assigned.status, 200);
  assert.equal(String((await Ticket.findById(foreign._id)).user), String(coordinator.user._id));
  const supportTickets = await request('/api/tickets', { token: support.token }); assert.equal(supportTickets.status, 200); assert.deepEqual(supportTickets.body.data.map((ticket) => ticket._id), [String(foreign._id)]);
  assert.equal((await request(`/api/tickets/${foreign._id}`, { token: support.token })).status, 200);
  const upload = async (token, data, options = {}) => {
    const form = new FormData(); form.append('file', new Blob([data], { type: options.mime || 'application/pdf' }), options.filename || 'synthetic.pdf');
    if (options.forged) form.append('owner', String(admin._id));
    const response = await fetch(`${base}/api/tickets/${foreign._id}/attachments`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form });
    return { status: response.status, body: await response.json() };
  };
  assert.equal((await upload(sales.token, '%PDF-fixture')).status, 403);
  assert.equal((await upload(support.token, 'not a pdf')).status, 400);
  assert.equal((await upload(support.token, '%PDF-fixture', { forged: true })).status, 400);
  const added = await upload(support.token, '%PDF-fixture', { filename: '../synthetic.pdf' });
  assert.equal(added.status, 201); assert.equal(added.body.data.filename, 'synthetic.pdf');
  assert.equal(added.body.data.bytes, undefined);
  const attachmentId = added.body.data._id;
  const savedAttachment = await TicketAttachment.findById(attachmentId).select('+bytes');
  assert.equal(String(savedAttachment.owner), String(coordinator.user._id)); assert.equal(String(savedAttachment.uploadedBy), String(support.user._id));
  assert.equal((await request(`/api/tickets/${foreign._id}/attachments`, { token: sales.token })).status, 404);
  assert.equal((await request(`/api/tickets/${foreign._id}/attachments`)).status, 401);
  assert.equal((await request(`/api/tickets/${own._id}/attachments/${attachmentId}`, { token: root })).status, 404);
  assert.equal((await request('/api/tickets/not-an-id/attachments', { token: root })).status, 400);
  const list = await request(`/api/tickets/${foreign._id}/attachments`, { token: support.token }); assert.equal(list.status, 200); assert.equal(list.body.data.length, 1); assert.equal(list.body.data[0].bytes, undefined);
  const downloaded = await fetch(`${base}/api/tickets/${foreign._id}/attachments/${attachmentId}`, { headers: { authorization: `Bearer ${support.token}` } });
  assert.equal(downloaded.status, 200); assert.equal(downloaded.headers.get('x-content-type-options'), 'nosniff'); assert.equal(await downloaded.text(), '%PDF-fixture');
  assert.equal((await fetch(`${base}/uploads/synthetic.pdf`)).status, 404);
  assert.equal((await request(`/api/tickets/${foreign._id}/comments`, { token: support.token, method: 'POST', body: { text: 'comment', author: String(admin._id) } })).status, 400);
  assert.equal((await request(`/api/tickets/${foreign._id}/comments`, { token: support.token, method: 'POST', body: { text: '  First synthetic comment  ' } })).status, 201);
  let commented = await Ticket.findById(foreign._id); assert.equal(commented.comments.length, 1); assert.equal(String(commented.comments[0].author), String(support.user._id)); assert.equal(commented.comments[0].text, 'First synthetic comment');
  const count = await request('/api/tickets/count', { token: support.token }); assert.equal(count.body.count, 1);
  assert.equal((await request(`/api/tickets/${foreign._id}`, { token: support.token, method: 'PUT', body: { status: 'closed' } })).status, 200);
  assert.equal((await Ticket.findById(foreign._id)).status, 'closed');
  const secondSupport = await request('/api/users', { token: root, method: 'POST', body: { name: 'Second synthetic support', email: 'second-support@example.test', password: 'FixturePassword123', phoneNum: '000', role: 'ticket_support_product_developer' } });
  assert.equal(secondSupport.status, 201); const secondLogin = await login('second-support@example.test'); assert.equal(secondLogin.status, 200);
  const secondId = secondSupport.body.data._id;
  // Pause after the first parent check but before the single scoped read.
  // Reassignment must deny both attachment metadata and file contents.
  for (const suffix of ['', `/${attachmentId}`]) {
    let reachedRead; const arrivedRead = new Promise((resolve) => { reachedRead = resolve; });
    let releaseRead; const readGate = new Promise((resolve) => { releaseRead = resolve; });
    const originalAggregate = Ticket.aggregate; let waitingRead = true;
    Ticket.aggregate = async function (...args) { if (waitingRead) { waitingRead = false; reachedRead(); await readGate; } return originalAggregate.apply(this, args); };
    let pendingRead;
    try {
      pendingRead = request(`/api/tickets/${foreign._id}/attachments${suffix}`, { token: support.token });
      await arrivedRead;
      assert.equal((await request(`/api/tickets/${foreign._id}/assignment`, { token: root, method: 'PUT', body: { agentId: secondId } })).status, 200);
    } finally { releaseRead(); }
    try { assert.equal((await pendingRead).status, 404); } finally { Ticket.aggregate = originalAggregate; }
    assert.equal((await request(`/api/tickets/${foreign._id}/assignment`, { token: root, method: 'PUT', body: { agentId: String(support.user._id) } })).status, 200);
  }
  // An upload paused before its transactional parent write must not commit
  // after reassignment removes the uploader's access.
  let reachedUpload; const uploadArrived = new Promise((resolve) => { reachedUpload = resolve; }); let releaseUpload; const uploadGate = new Promise((resolve) => { releaseUpload = resolve; });
  const originalTicketLock = Ticket.findOneAndUpdate; let firstTicketLock = true;
  Ticket.findOneAndUpdate = async function (...args) { if (firstTicketLock && args[1]?.$inc?.__v) { firstTicketLock = false; reachedUpload(); await uploadGate; } return originalTicketLock.apply(this, args); };
  let pendingUpload;
  try { pendingUpload = upload(support.token, '%PDF-racing'); await uploadArrived; assert.equal((await request(`/api/tickets/${foreign._id}/assignment`, { token: root, method: 'PUT', body: { agentId: secondId } })).status, 200); }
  finally { releaseUpload(); }
  try { assert.equal((await pendingUpload).status, 404); } finally { Ticket.findOneAndUpdate = originalTicketLock; }
  assert.equal(await TicketAttachment.countDocuments({ ticket: foreign._id }), 1);
  assert.equal((await request(`/api/tickets/${foreign._id}/attachments/${attachmentId}`, { token: support.token })).status, 404);
  const reassignedDownload = await fetch(`${base}/api/tickets/${foreign._id}/attachments/${attachmentId}`, { headers: { authorization: `Bearer ${secondLogin.body.token}` } });
  assert.equal(reassignedDownload.status, 200); assert.equal(await reassignedDownload.text(), '%PDF-fixture');
  assert.equal((await request(`/api/tickets/${foreign._id}/attachments/${attachmentId}`, { token: secondLogin.body.token, method: 'DELETE' })).status, 403);
  assert.equal((await request(`/api/tickets/${foreign._id}/attachments/${attachmentId}`, { token: root, method: 'DELETE' })).status, 200);
  assert.equal(await TicketAttachment.countDocuments({ _id: attachmentId }), 0);
  assert.equal((await request(`/api/tickets/${foreign._id}`, { token: support.token, method: 'PUT', body: { status: 'active' } })).status, 404);
  assert.equal((await request(`/api/tickets/${foreign._id}/comments`, { token: support.token, method: 'POST', body: { text: 'stale agent' } })).status, 404);
  assert.deepEqual((await request('/api/tickets', { token: secondLogin.body.token })).body.data.map((ticket) => ticket._id), [String(foreign._id)]);
  assert.equal((await request(`/api/tickets/${foreign._id}/comments`, { token: secondLogin.body.token, method: 'POST', body: { text: 'Second synthetic comment' } })).status, 201);
  commented = await Ticket.findById(foreign._id); assert.equal(commented.comments.length, 2); assert.equal(String(commented.comments[1].author), secondId);
  assert.equal((await request(`/api/tickets/${foreign._id}`, { token: secondLogin.body.token, method: 'PUT', body: { status: 'active' } })).status, 200);
  assert.equal((await request(`/api/tickets/${foreign._id}/assignment`, { token: root, method: 'PUT', body: { agentId: String(support.user._id) } })).status, 200);
  // Pause before the eligibility write, commit a deactivation, then let the
  // real transactional assignment continue against the changed user.
  let reached; const arrived = new Promise((resolve) => { reached = resolve; }); let release; const gate = new Promise((resolve) => { release = resolve; });
  const originalLock = User.findOneAndUpdate; let firstLock = true;
  User.findOneAndUpdate = async function (...args) { if (firstLock && args[1]?.$inc?.assignmentGuardVersion) { firstLock = false; reached(); await gate; } return originalLock.apply(this, args); };
  let pendingAssignment;
  try {
    pendingAssignment = request(`/api/tickets/${own._id}/assignment`, { token: root, method: 'PUT', body: { agentId: String(support.user._id) } });
    await arrived; await User.updateOne({ _id: support.user._id }, { $set: { isWork: false } });
  } finally { release(); }
  try { assert.equal((await pendingAssignment).status, 404); } finally { User.findOneAndUpdate = originalLock; }
  assert.equal((await Ticket.findById(own._id)).assignedAgent, null);
  assert.equal((await request(`/api/tickets/${own._id}/assignment`, { token: root, method: 'PUT', body: { agentId: String(support.user._id) } })).status, 404);
  assert.equal(String((await Ticket.findById(foreign._id)).assignedAgent), String(support.user._id));
  assert.equal((await login(support.user.email)).status, 401);
  await Role.updateOne({ key: 'purchase_manager' }, { $set: { active: false } });
  assert.equal((await request('/api/auth/permissions', { token: root })).body.data.assignableRoles.includes('purchase_manager'), false);
  assert.equal((await request(`/api/users/${sales.user._id}`, { token: root, method: 'PUT', body: { role: 'purchase_manager' } })).status, 400);
  assert.equal((await User.findById(sales.user._id)).role, 'sales_executive');
  await Role.updateOne({ key: 'purchase_manager' }, { $set: { active: true } });
  assert.equal((await request(`/api/users/${sales.user._id}`, { token: root, method: 'PUT', body: { role: 'purchase_manager', department: 'forged' } })).status, 400);
  const change = await request(`/api/users/${sales.user._id}`, { token: root, method: 'PUT', body: { role: 'purchase_manager' } });
  assert.equal(change.status, 200); assert.equal((await request('/api/auth/me', { token: sales.token })).status, 401);
  const relogin = await login(sales.user.email); assert.equal(relogin.status, 200); assert.equal(relogin.body.data.role, 'purchase_manager');
  await User.updateOne({ _id: sales.user._id }, { $set: { isWork: false } }); assert.equal((await login(sales.user.email)).status, 401);
  t.diagnostic('14 synthetic accounts created through authorized HTTP, logged in, returned all 3360 exact decisions and joined only server-derived rooms; resource fence denied unavailable workflows');
});
