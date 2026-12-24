// Synthetic-only destructive test. Refuse every target except the verified,
// newly created disposable replica set and empty database below.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const mongoose = require('mongoose');
const express = require('express');
const crypto = require('node:crypto');
const User = require('../models/User');
const Role = require('../models/Role');
const PermissionRegistry = require('../models/PermissionRegistry');
const Warehouse = require('../models/Warehouse');
const Membership = require('../models/WarehouseMembership');
const InventoryBalance = require('../models/InventoryBalance');
const InventoryTransaction = require('../models/InventoryTransaction');
const InventoryMutationReceipt = require('../models/InventoryMutationReceipt');
const RawMaterial = require('../models/RawMaterial');
const Category = require('../models/Category');
const Unit = require('../models/Unit');
const PurchaseRequisition = require('../models/PurchaseRequisition');
const { buildRegistryFromWorkbook, ROLES, getPermissionDecision } = require('../services/rbacRegistryService');

const URI = 'mongodb://127.0.0.1:39284/codex-rbac14-lifecycle-test?replicaSet=codexRbac14Lifecycle';
const DIR = path.resolve(__dirname, '../../.tmp-rbac14-lifecycle-39284').toLowerCase();

test('warehouse transfers enforce membership and transaction races through HTTP', async (t) => {
  const pid = Number(process.env.RBAC14_LIFECYCLE_PID);
  if (process.env.RBAC14_LIFECYCLE_URI !== URI || !Number.isSafeInteger(pid) || pid <= 0) throw Error('Refusing non-disposable target');
  await mongoose.connect(URI, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 8000 });
  let verified = false; let server; const oldSecret = process.env.JWT_SECRET; process.env.JWT_SECRET = 'synthetic-warehouse-transfer-test';
  t.after(async () => { try { if (server) await new Promise((resolve) => server.close(resolve)); if (verified && mongoose.connection.name === 'codex-rbac14-lifecycle-test') await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); if (oldSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = oldSecret; } });
  const db = mongoose.connection.db.admin(); const status = await db.serverStatus(); const options = (await db.command({ getCmdLineOpts: 1 })).parsed; const hello = await db.command({ hello: 1 });
  if (status.pid !== pid || options.net?.port !== 39284 || options.replication?.replSet !== 'codexRbac14Lifecycle' || path.resolve(options.storage?.dbPath || '').toLowerCase() !== DIR || hello.setName !== 'codexRbac14Lifecycle' || !hello.isWritablePrimary || mongoose.connection.name !== 'codex-rbac14-lifecycle-test') throw Error('Refusing process identity');
  assert.equal((await mongoose.connection.db.listCollections({}, { nameOnly: true }).toArray()).length, 0); verified = true;
  const registry = { ...buildRegistryFromWorkbook(), active: true }; await PermissionRegistry.create(registry);
  await Role.insertMany(registry.roles.map((role) => ({ ...role, active: true, registryVersion: registry.version, sourceChecksum: registry.source.checksum })));
  const actors = {};
  for (const role of ROLES) actors[role.key] = await User.create({ name: `Synthetic ${role.key}`, email: `${role.key}@example.test`, password: 'FixturePassword123', phoneNum: '000', role: role.key });
  const app = express(); app.use(express.json()); app.use('/api/auth', require('../routes/auth')); app.use('/api/warehouses', require('../routes/warehouseRoutes')); app.use('/api/inventory', require('../routes/inventoryRoutes')); app.use('/api/purchase-requisitions', require('../routes/purchaseRequisitionRoutes'));
  server = await new Promise((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); }); const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (route, token, method = 'GET', body) => { const response = await fetch(`${base}${route}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: response.status, body: await response.json() }; };
  const login = async (role) => { const result = await request('/api/auth/login', null, 'POST', { email: `${role}@example.test`, password: 'FixturePassword123' }); assert.equal(result.status, 200); return result.body.token; };
  const tokens = {}; for (const role of ROLES) tokens[role.key] = await login(role.key);
  const root = tokens.super_admin; const inventory = actors.inventory_store_manager;
  const a = await Warehouse.create({ warehouseCode: 'A', warehouseName: 'A', location: 'fixture' });
  const b = await Warehouse.create({ warehouseCode: 'B', warehouseName: 'B', location: 'fixture' });
  const c = await Warehouse.create({ warehouseCode: 'C', warehouseName: 'C', location: 'fixture' });
  const item = await RawMaterial.create({ materialCode: 'MAT', materialName: 'Material', category: new mongoose.Types.ObjectId(), unit: new mongoose.Types.ObjectId() });
  const requisitions = {};
  for (const role of ROLES) requisitions[role.key] = await PurchaseRequisition.create({ requisitionNo: `PR-${role.key}`, department: 'fixture', requestedBy: actors[role.key]._id, submittedBy: actors[role.key]._id, status: 'PENDING', items: [{ itemType: 'RawMaterial', item: item._id, requestedQuantity: 1, itemNameSnapshot: 'Fixture item', estimatedUnitPrice: 901 }] });
  for (const role of ROLES) {
    const response = await request('/api/purchase-requisitions', tokens[role.key]); assert.equal(response.status, 200, role.key);
    if (['admin', 'super_admin'].includes(role.key)) assert.equal(response.body.count, 14, role.key);
    else {
      assert.equal(response.body.count, 1, role.key); assert.equal(response.body.data[0]._id, String(requisitions[role.key]._id));
      assert.equal(response.body.data[0].items[0].estimatedUnitPrice, undefined);
      assert.equal((await request(`/api/purchase-requisitions/${requisitions[role.key]._id}`, tokens[role.key])).status, 200, role.key);
      assert.equal((await request(`/api/purchase-requisitions/${requisitions.super_admin._id}`, tokens[role.key])).status, 404, role.key);
      assert.equal((await request(`/api/purchase-requisitions?requestedBy=${actors.super_admin._id}`, tokens[role.key])).status, 400, role.key);
    }
  }
  await PurchaseRequisition.create({ requisitionNo: 'PR-LEGACY', department: 'fixture', requestedBy: actors.inventory_store_manager._id, legacyIdentity: true, items: [{ itemType: 'RawMaterial', item: item._id, requestedQuantity: 1 }] });
  await PurchaseRequisition.collection.insertOne({ requisitionNo: 'PR-MALFORMED', department: 'fixture', requestedBy: [actors.inventory_store_manager._id], items: [], legacyIdentity: false });
  assert.equal((await request('/api/purchase-requisitions', tokens.inventory_store_manager)).body.count, 1);
  assert.equal((await request('/api/purchase-requisitions', tokens.purchase_manager, 'POST', { requestedBy: String(actors.super_admin._id) })).status, 403);
  assert.equal((await request(`/api/purchase-requisitions/${requisitions.inventory_store_manager._id}/status`, tokens.inventory_store_manager, 'PUT', { status: 'APPROVED' })).status, 403);
  await InventoryBalance.create({ itemType: 'RawMaterial', item: item._id, warehouse: a._id, quantity: 10 });
  const payload = { itemType: 'RawMaterial', item: String(item._id), sourceWarehouse: String(a._id), destinationWarehouse: String(b._id), quantity: 3 };
  const transfer = (token, body = payload, suffix = '') => request(`/api/inventory/transfer${suffix}`, token, 'POST', { ...body, requestId: body.requestId || crypto.randomUUID() });
  assert.equal((await request('/api/inventory/transfer', tokens.inventory_store_manager, 'POST', payload)).status, 400);
  assert.equal((await request('/api/inventory/transfer', tokens.admin, 'POST', payload)).status, 400);
  for (const requestId of ['', 'not-a-uuid', ['00000000-0000-4000-8000-000000000000'], 42]) {
    assert.equal((await request('/api/inventory/transfer', tokens.inventory_store_manager, 'POST', { ...payload, requestId })).status, 400);
  }
  assert.equal((await transfer(tokens.admin)).status, 503);
  // Other roles never get access merely from the client-supplied IDs.
  for (const role of ROLES) {
    if (['admin', 'super_admin'].includes(role.key)) continue;
    const result = await transfer(tokens[role.key]);
    const granted = getPermissionDecision(registry, role.key, 'stock_transfer', 'create');
    if (['coordinator', 'engineer'].includes(role.key) || !granted) assert.equal(result.status, 403, role.key);
    else assert.equal(result.status, 503, `${role.key}: missing uniqueness safeguard`);
  }
  assert.equal(await InventoryTransaction.countDocuments(), 0);
  // Create only in this verified, disposable database; production indexes are untouched.
  await InventoryBalance.collection.createIndex({ itemType: 1, item: 1, warehouse: 1 }, { unique: true });
  // POL-04 requires explicit assignments independently of membership or stock.
  const assign = async (record) => { for (const warehouse of [a, b]) assert.equal((await request(`/api/warehouses/${warehouse._id}/items`, root, 'POST', { itemType: 'RawMaterial', item: String(record._id) })).status, 201); };
  await assign(item);
  let token = tokens.inventory_store_manager;
  assert.equal((await transfer(token)).status, 404);
  await User.updateOne({ _id: inventory._id }, { $set: { isWork: false } }); assert.equal((await transfer(token)).status, 401);
  await User.updateOne({ _id: inventory._id }, { $set: { isWork: true, userDeleted: true } }); assert.equal((await transfer(token)).status, 401);
  await User.updateOne({ _id: inventory._id }, { $set: { userDeleted: false } });
  const memberPath = (warehouse) => `/api/warehouses/${warehouse._id}/members/${inventory._id}`;
  assert.equal((await request(memberPath(a), root, 'PUT', {})).status, 200); token = await login('inventory_store_manager');
  assert.equal((await transfer(token)).status, 404);
  assert.equal((await request(memberPath(b), root, 'PUT', {})).status, 200); token = await login('inventory_store_manager');
  await Warehouse.updateOne({ _id: b._id }, { $set: { status: 'Inactive' } }); assert.equal((await transfer(token)).status, 404);
  await Warehouse.updateOne({ _id: b._id }, { $set: { status: 'Active' } });
  assert.equal((await transfer(token, { ...payload, destinationWarehouse: String(c._id) })).status, 404);
  assert.equal((await transfer(token, { ...payload, sourceWarehouse: String(c._id), destinationWarehouse: String(a._id) })).status, 404);
  assert.equal((await transfer(token, { ...payload, item: String(new mongoose.Types.ObjectId()) })).status, 404);
  assert.equal((await transfer(token, { ...payload, item: [String(item._id)] })).status, 400);
  assert.equal((await transfer(token, { ...payload, owner: String(actors.super_admin._id) })).status, 400);
  assert.equal((await transfer(token, payload, '?warehouse=forged')).status, 400);
  const initialTransfer = { ...payload, requestId: crypto.randomUUID() };
  assert.equal((await transfer(token, initialTransfer)).status, 201);
  assert.equal((await InventoryBalance.findOne({ item: item._id, warehouse: a._id })).quantity, 7);
  assert.equal((await InventoryBalance.findOne({ item: item._id, warehouse: b._id })).quantity, 3);
  assert.equal(await InventoryTransaction.countDocuments(), 2);
  // Distinct request IDs represent distinct transfer intentions.
  const pair = await Promise.all([transfer(token, { ...payload, quantity: 2 }), transfer(token, { ...payload, quantity: 2 })]);
  assert.deepEqual(pair.map((entry) => entry.status), [201, 201]);
  assert.equal(new Set(pair.map((entry) => entry.body.data.batchId)).size, 2);
  assert.equal((await InventoryBalance.findOne({ item: item._id, warehouse: a._id })).quantity, 3);
  assert.equal((await InventoryBalance.findOne({ item: item._id, warehouse: b._id })).quantity, 7);
  assert.equal(await InventoryTransaction.countDocuments(), 6);
  let reached; const arrived = new Promise((resolve) => { reached = resolve; }); let release; const gate = new Promise((resolve) => { release = resolve; });
  const original = User.findOneAndUpdate; let waiting = true;
  User.findOneAndUpdate = async function (...args) { if (waiting && args[0]?.role === 'inventory_store_manager' && args[1]?.$inc?.assignmentGuardVersion) { waiting = false; reached(); await gate; } return original.apply(this, args); };
  let pending;
  try { pending = transfer(token, { ...payload, quantity: 1 }); await arrived; assert.equal((await request(memberPath(b), root, 'DELETE')).status, 200); }
  finally { release(); }
  try { assert.equal((await pending).status, 401); } finally { User.findOneAndUpdate = original; }
  assert.equal(await Membership.countDocuments({ user: inventory._id, warehouse: b._id }), 0);
  assert.equal((await InventoryBalance.findOne({ item: item._id, warehouse: a._id })).quantity, 3);
  assert.equal(await InventoryTransaction.countDocuments(), 6);

  const production = actors.production_manager;
  for (const warehouse of [a, b]) assert.equal((await request(`/api/warehouses/${warehouse._id}/members/${production._id}`, root, 'PUT', {})).status, 200);
  const productionToken = await login('production_manager');
  assert.equal((await transfer(productionToken, { ...payload, sourceWarehouse: String(b._id), destinationWarehouse: String(a._id), quantity: 1 })).status, 201);
  // Existing Super Admin company-wide behavior remains independent of membership.
  assert.equal((await transfer(root, { ...payload, quantity: 1 })).status, 201);
  assert.equal((await InventoryBalance.findOne({ item: item._id, warehouse: a._id })).quantity, 3);
  assert.equal((await InventoryBalance.findOne({ item: item._id, warehouse: b._id })).quantity, 7);
  assert.equal(await InventoryTransaction.countDocuments(), 10);
  assert.equal((await transfer(tokens.admin, { ...payload, sourceWarehouse: String(b._id), destinationWarehouse: String(a._id), quantity: 1 })).status, 201);
  assert.equal((await InventoryBalance.findOne({ item: item._id, warehouse: a._id })).quantity, 4);
  assert.equal(await InventoryTransaction.countDocuments(), 12);
  for (const warehouse of [a, b]) assert.equal((await request(`/api/warehouses/${warehouse._id}/members/${actors.manager._id}`, root, 'PUT', {})).status, 200);
  const managerTransferToken = await login('manager'); assert.equal((await transfer(managerTransferToken, { ...payload, quantity: 1 })).status, 201);
  assert.equal((await InventoryBalance.findOne({ item: item._id, warehouse: a._id })).quantity, 3);
  assert.equal(await InventoryTransaction.countDocuments(), 14);
  // Use a separate item so replay, conflict, rollback and concurrent-key
  // assertions do not alter the established race fixture above.
  const replayCategory = await Category.create({ name: 'Replay category' }), replayUnit = await Unit.create({ name: 'Replay unit' });
  const replayItem = await RawMaterial.create({ materialCode: 'REPLAY', materialName: 'Replay material', category: replayCategory._id, unit: replayUnit._id });
  await assign(replayItem);
  await InventoryBalance.create({ itemType: 'RawMaterial', item: replayItem._id, warehouse: a._id, quantity: 10 });
  const sameRequest = { itemType: 'RawMaterial', item: String(replayItem._id), sourceWarehouse: String(a._id), destinationWarehouse: String(b._id), quantity: 3, requestId: crypto.randomUUID() };
  const beforeReplayLedger = await InventoryTransaction.countDocuments(), beforeReplayReceipts = await InventoryMutationReceipt.countDocuments();
  const identical = await Promise.all([transfer(managerTransferToken, sameRequest), transfer(managerTransferToken, sameRequest)]);
  assert.deepEqual(identical.map((row) => row.status), [201, 201]); assert.equal(identical[0].body.data.batchId, identical[1].body.data.batchId); assert.equal(identical.filter((row) => row.body.data.replayed).length, 1);
  const originalResult = identical.find((row) => !row.body.data.replayed).body.data;
  const { replayed, ...replayedResult } = identical.find((row) => row.body.data.replayed).body.data;
  assert.equal(replayed, true); assert.deepEqual(replayedResult, originalResult);
  assert.equal((await transfer(managerTransferToken, sameRequest)).body.data.replayed, true);
  assert.equal((await transfer(managerTransferToken, { ...sameRequest, quantity: '3.0' })).status, 409);
  const savedTransferReceipt = await InventoryMutationReceipt.findById(`${actors.manager._id}:transfer:${sameRequest.requestId}`).lean();
  assert.match(savedTransferReceipt.request, /^sha256:[0-9a-f]{64}$/);
  assert.equal((await transfer(managerTransferToken, { ...sameRequest, quantity: 4 })).status, 409);
  assert.equal((await InventoryBalance.findOne({ item: replayItem._id, warehouse: a._id })).quantity, 7);
  assert.equal((await InventoryBalance.findOne({ item: replayItem._id, warehouse: b._id })).quantity, 3);
  assert.equal(await InventoryTransaction.countDocuments(), beforeReplayLedger + 2); assert.equal(await InventoryMutationReceipt.countDocuments(), beforeReplayReceipts + 1);
  const insufficient = { ...sameRequest, quantity: 99, requestId: crypto.randomUUID() };
  assert.equal((await transfer(managerTransferToken, insufficient)).status, 409);
  assert.equal(await InventoryMutationReceipt.countDocuments(), beforeReplayReceipts + 1); assert.equal(await InventoryTransaction.countDocuments(), beforeReplayLedger + 2);
  const different = await Promise.all([transfer(managerTransferToken, { ...sameRequest, quantity: 1, requestId: crypto.randomUUID() }), transfer(managerTransferToken, { ...sameRequest, quantity: 1, requestId: crypto.randomUUID() })]);
  assert.deepEqual(different.map((row) => row.status), [201, 201]); assert.notEqual(different[0].body.data.batchId, different[1].body.data.batchId);
  assert.equal((await InventoryBalance.findOne({ item: replayItem._id, warehouse: a._id })).quantity, 5); assert.equal(await InventoryTransaction.countDocuments(), beforeReplayLedger + 6);
  // Same key is scoped to actor + transfer; company-wide Admin retains its
  // warehouse access while gaining the same replay guarantee.
  const [adminFirst, adminRetry] = await Promise.all([transfer(tokens.admin, { ...sameRequest, quantity: 1 }, '?ignored=1'), transfer(tokens.admin, { ...sameRequest, quantity: 1 })]);
  assert.equal(adminFirst.status, 201); assert.equal(adminRetry.status, 201); assert.equal([adminFirst, adminRetry].filter((row) => row.body.data.replayed).length, 1); assert.equal(adminFirst.body.data.batchId, adminRetry.body.data.batchId);
  assert.equal((await transfer(tokens.admin, { ...sameRequest, quantity: 1, notes: 'changed' })).status, 409);
  assert.notEqual(adminFirst.body.data.batchId, identical[0].body.data.batchId);
  assert.equal((await InventoryBalance.findOne({ item: replayItem._id, warehouse: a._id })).quantity, 4);

  // A successful historical receipt does not bypass current membership.
  const managerMembership = `/api/warehouses/${b._id}/members/${actors.manager._id}`;
  assert.equal((await request(managerMembership, root, 'DELETE')).status, 200);
  assert.equal((await transfer(managerTransferToken, sameRequest)).status, 401);
  let refreshedManager = await login('manager'); assert.equal((await transfer(refreshedManager, sameRequest)).status, 404);
  assert.equal((await request(managerMembership, root, 'PUT', {})).status, 200);
  refreshedManager = await login('manager'); assert.equal((await transfer(refreshedManager, sameRequest)).body.data.replayed, true);
  const rollbackLedger = await InventoryTransaction.countDocuments(), rollbackReceipts = await InventoryMutationReceipt.countDocuments();
  const createReceipt = InventoryMutationReceipt.create;
  InventoryMutationReceipt.create = async () => { throw new Error('Synthetic receipt persistence failure'); };
  try { assert.equal((await transfer(refreshedManager, { ...sameRequest, requestId: crypto.randomUUID() })).status, 503); } finally { InventoryMutationReceipt.create = createReceipt; }
  assert.equal((await InventoryBalance.findOne({ item: replayItem._id, warehouse: a._id })).quantity, 4);
  assert.equal(await InventoryTransaction.countDocuments(), rollbackLedger); assert.equal(await InventoryMutationReceipt.countDocuments(), rollbackReceipts);
  // The same UUID on another operation has a separate receipt namespace.
  const stockWithSameId = await request('/api/inventory/stock-in', refreshedManager, 'POST', { itemType: 'RawMaterial', item: String(replayItem._id), warehouse: String(a._id), quantity: 1, requestId: sameRequest.requestId });
  assert.equal(stockWithSameId.status, 201); assert.equal((await InventoryBalance.findOne({ item: replayItem._id, warehouse: a._id })).quantity, 5);

  assert.equal((await request(memberPath(b), root, 'PUT', {})).status, 200); token = await login('inventory_store_manager');
  let itemReached; const itemArrived = new Promise((resolve) => { itemReached = resolve; }); let itemRelease; const itemGate = new Promise((resolve) => { itemRelease = resolve; });
  const originalItemLock = RawMaterial.findOneAndUpdate; let itemWaiting = true;
  RawMaterial.findOneAndUpdate = async function (...args) { if (itemWaiting && args[1]?.$inc?.__v) { itemWaiting = false; itemReached(); await itemGate; } return originalItemLock.apply(this, args); };
  let pendingItem;
  try { pendingItem = transfer(token, { ...payload, quantity: 1 }); await itemArrived; await RawMaterial.updateOne({ _id: item._id }, { $set: { status: 'Inactive' } }); }
  finally { itemRelease(); }
  try { assert.equal((await pendingItem).status, 404); } finally { RawMaterial.findOneAndUpdate = originalItemLock; }
  await RawMaterial.updateOne({ _id: item._id }, { $set: { status: 'Active' } });
  assert.equal((await InventoryBalance.findOne({ item: item._id, warehouse: a._id })).quantity, 3); assert.equal(await InventoryTransaction.countDocuments(), beforeReplayLedger + 9);
  let permissionReached; const permissionArrived = new Promise((resolve) => { permissionReached = resolve; }); let permissionRelease; const permissionGate = new Promise((resolve) => { permissionRelease = resolve; });
  let permissionWaiting = true;
  User.findOneAndUpdate = async function (...args) { if (permissionWaiting && args[0]?.role === 'inventory_store_manager' && args[1]?.$inc?.assignmentGuardVersion) { permissionWaiting = false; permissionReached(); await permissionGate; } return original.apply(this, args); };
  let pendingPermission;
  try {
    pendingPermission = transfer(token, { ...payload, quantity: 1 }); await permissionArrived;
    const revokePermission = await request('/api/auth/permissions/config/update', root, 'POST', { expectedVersion: 0, roleKey: 'inventory_store_manager', changes: [{ moduleKey: 'stock_transfer', actionKey: 'create', value: false }] });
    assert.equal(revokePermission.status, 200);
  } finally { permissionRelease(); }
  try { assert.equal((await pendingPermission).status, 401); } finally { User.findOneAndUpdate = original; }
  token = await login('inventory_store_manager'); assert.equal((await transfer(token)).status, 403); assert.equal((await transfer(token, initialTransfer)).status, 403);
  assert.equal((await InventoryBalance.findOne({ item: item._id, warehouse: a._id })).quantity, 3);
  assert.equal(await InventoryTransaction.countDocuments(), beforeReplayLedger + 9);
  assert.equal((await request('/api/auth/permissions/config/update', root, 'POST', { expectedVersion: 1, roleKey: 'purchase_manager', changes: [{ moduleKey: 'purchase_requests', actionKey: 'view', value: false }] })).status, 200);
  assert.equal((await request('/api/purchase-requisitions', tokens.purchase_manager)).status, 401);
  const managerToken = await login('purchase_manager'); assert.equal((await request('/api/purchase-requisitions', managerToken)).status, 403);
  // Different actors using the same UUID have independent receipts, while the
  // unique balance index prevents duplicate destination balances.
  const crossItem = await RawMaterial.create({ materialCode: 'CROSS', materialName: 'Cross actor material', category: replayCategory._id, unit: replayUnit._id });
  await assign(crossItem);
  await InventoryBalance.create({ itemType: 'RawMaterial', item: crossItem._id, warehouse: a._id, quantity: 10 });
  const crossBody = { itemType: 'RawMaterial', item: String(crossItem._id), sourceWarehouse: String(a._id), destinationWarehouse: String(b._id), quantity: 1, requestId: crypto.randomUUID() };
  const cross = await Promise.all([transfer(refreshedManager, crossBody), transfer(tokens.admin, crossBody)]);
  assert.deepEqual(cross.map((row) => row.status), [201, 201]); assert.notEqual(cross[0].body.data.batchId, cross[1].body.data.batchId);
  assert.equal(await InventoryBalance.countDocuments({ itemType: 'RawMaterial', item: crossItem._id, warehouse: b._id }), 1);
  assert.equal((await InventoryBalance.findOne({ item: crossItem._id, warehouse: a._id })).quantity, 8);
  assert.equal((await InventoryBalance.findOne({ item: crossItem._id, warehouse: b._id })).quantity, 2);
  // The same actor retains the same receipt identity across a legitimate role
  // change, while the old session is invalidated and authorization rechecked.
  await User.updateOne({ _id: actors.manager._id }, { $set: { role: 'admin' }, $inc: { sessionVersion: 1 } });
  assert.equal((await transfer(refreshedManager, sameRequest)).status, 401);
  const changedRoleToken = await login('manager'); const afterRoleChange = await transfer(changedRoleToken, sameRequest);
  assert.equal(afterRoleChange.status, 201); assert.equal(afterRoleChange.body.data.replayed, true); assert.equal(afterRoleChange.body.data.batchId, identical[0].body.data.batchId);
  await User.updateOne({ _id: actors.manager._id }, { $set: { role: 'manager' }, $inc: { sessionVersion: 1 } });
});
