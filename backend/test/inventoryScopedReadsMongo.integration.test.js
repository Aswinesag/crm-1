// Destructive only to the exact independently verified disposable test target.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const mongoose = require('mongoose');
const express = require('express');
const User = require('../models/User');
const Role = require('../models/Role');
const Registry = require('../models/PermissionRegistry');
const Warehouse = require('../models/Warehouse');
const WarehouseMembership = require('../models/WarehouseMembership');
const InventoryBalance = require('../models/InventoryBalance');
const InventoryTransaction = require('../models/InventoryTransaction');
const RawMaterial = require('../models/RawMaterial');
const Category = require('../models/Category');
const Unit = require('../models/Unit');
const InventoryAudit = require('../models/InventoryAudit');
const InventoryMutationReceipt = require('../models/InventoryMutationReceipt');
const crypto = require('node:crypto');
const { buildRegistryFromWorkbook, ROLES, getPermissionDecision } = require('../services/rbacRegistryService');
const URI = 'mongodb://127.0.0.1:39284/codex-rbac14-lifecycle-test?replicaSet=codexRbac14Lifecycle';
const DIR = path.resolve(__dirname, '../../.tmp-rbac14-lifecycle-39284').toLowerCase();

test('transaction history and reorder alerts use persisted warehouse scope', async (t) => {
  const pid = Number(process.env.RBAC14_LIFECYCLE_PID);
  if (process.env.RBAC14_LIFECYCLE_URI !== URI || !Number.isSafeInteger(pid) || pid <= 0) throw Error('Refusing non-disposable target');
  await mongoose.connect(URI, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 8000 });
  let verified = false; let server; const oldSecret = process.env.JWT_SECRET; process.env.JWT_SECRET = 'synthetic-inventory-read-test';
  t.after(async () => { try { if (server) await new Promise((resolve) => server.close(resolve)); if (verified && mongoose.connection.name === 'codex-rbac14-lifecycle-test') await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); if (oldSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = oldSecret; } });
  const db = mongoose.connection.db.admin(); const status = await db.serverStatus(); const opts = (await db.command({ getCmdLineOpts: 1 })).parsed; const hello = await db.command({ hello: 1 });
  if (status.pid !== pid || opts.net?.port !== 39284 || opts.replication?.replSet !== 'codexRbac14Lifecycle' || path.resolve(opts.storage?.dbPath || '').toLowerCase() !== DIR || hello.setName !== 'codexRbac14Lifecycle' || !hello.isWritablePrimary || mongoose.connection.name !== 'codex-rbac14-lifecycle-test') throw Error('Unsafe replica identity');
  assert.equal((await mongoose.connection.db.listCollections({}, { nameOnly: true }).toArray()).length, 0); verified = true;
  const registry = { ...buildRegistryFromWorkbook(), active: true }; await Registry.create(registry);
  await Role.insertMany(registry.roles.map((role) => ({ ...role, active: true, registryVersion: registry.version, sourceChecksum: registry.source.checksum })));
  const users = {};
  for (const role of ROLES) users[role.key] = await User.create({ name: `Fixture ${role.key}`, email: `${role.key}@example.test`, password: 'FixturePassword123', phoneNum: '000', role: role.key });
  const app = express(); app.use(express.json()); app.use('/api/auth', require('../routes/auth')); app.use('/api/warehouses', require('../routes/warehouseRoutes')); app.use('/api/inventory', require('../routes/inventoryRoutes')); app.use('/api/stock-movements', require('../routes/stockMovementRoutes')); app.use('/api/erp-dashboard', require('../routes/dashboard/erpDashboardRoutes')); app.use('/api/dashboard', require('../routes/dashboardRoutes')); app.use('/api/dashboard', require('../routes/inventoryDashboardRoutes'));
  server = await new Promise((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); }); const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (url, token, method = 'GET', body, { addTransferId = true } = {}) => { if (addTransferId && url.split('?')[0] === '/api/inventory/transfer' && method === 'POST' && body && !Object.hasOwn(body, 'requestId')) body = { ...body, requestId: crypto.randomUUID() }; const response = await fetch(`${base}${url}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: response.status, body: await response.json() }; };
  const login = async (role) => { const result = await request('/api/auth/login', null, 'POST', { email: `${role}@example.test`, password: 'FixturePassword123' }); assert.equal(result.status, 200); return result.body.token; };
  const tokens = {}; for (const role of ROLES) tokens[role.key] = await login(role.key);
  for (const role of ROLES) {
    const snapshot = await request('/api/auth/permissions', tokens[role.key]); assert.equal(snapshot.status, 200, role.key);
    const expectedScope = ['admin', 'super_admin'].includes(role.key) ? 'company_wide' : ['coordinator', 'engineer'].includes(role.key) ? 'unavailable' : 'warehouse_membership';
    assert.equal(snapshot.body.data.inventoryScope, expectedScope, role.key);
  }
  const root = tokens.super_admin, user = users.inventory_store_manager;
  const a = await Warehouse.create({ warehouseCode: 'A', warehouseName: 'A', location: 'test', contactNumber: 'private' });
  const b = await Warehouse.create({ warehouseCode: 'B', warehouseName: 'B', location: 'test' });
  const c = await Warehouse.create({ warehouseCode: 'C', warehouseName: 'C', location: 'test' });
  // Corrupt or forged membership records must not establish a scope.
  await WarehouseMembership.collection.insertMany([{ _id: `${user._id}:forged`, user: user._id, warehouse: c._id }, { _id: `${user._id}:array`, user: [user._id], warehouse: c._id }]);
  const category = await Category.create({ name: 'Fixture category' }), unit = await Unit.create({ name: 'Fixture unit' });
  const item = await RawMaterial.create({ materialCode: 'VISIBLE', materialName: 'Visible material', category: category._id, unit: unit._id, costPrice: 999, reorderLevel: 4 });
  const low = await RawMaterial.create({ materialCode: 'EMPTY', materialName: 'Empty material', category: category._id, unit: unit._id, reorderLevel: 2 });
  const hidden = await RawMaterial.create({ materialCode: 'HIDDEN', materialName: 'Hidden material', category: category._id, unit: unit._id, reorderLevel: 200 });
  const unlinked = await RawMaterial.create({ materialCode: 'UNLINKED', materialName: 'Unlinked material', category: category._id, unit: unit._id, reorderLevel: 4 });
  await InventoryBalance.create([{ itemType: 'RawMaterial', item: item._id, warehouse: a._id, quantity: 1 }, { itemType: 'RawMaterial', item: item._id, warehouse: b._id, quantity: 1 }, { itemType: 'RawMaterial', item: item._id, warehouse: c._id, quantity: 100 }, { itemType: 'RawMaterial', item: low._id, warehouse: b._id, quantity: 0 }, { itemType: 'RawMaterial', item: hidden._id, warehouse: c._id, quantity: 1 }]);
  assert.equal((await request('/api/inventory/stock-in', tokens.inventory_store_manager, 'POST', { itemType: 'RawMaterial', item: String(item._id), warehouse: String(a._id), quantity: 1, requestId: crypto.randomUUID() })).status, 503);
  await InventoryBalance.collection.createIndex({ itemType: 1, item: 1, warehouse: 1 }, { unique: true });
  // Explicit synthetic assignments replace the former balance-implies-access
  // fixture assumption; the unlinked item and foreign warehouse remain unassigned.
  for (const [warehouse, assignedItem] of [[a, item], [b, item], [b, low]]) {
    const assigned = await request(`/api/warehouses/${warehouse._id}/items`, root, 'POST', { itemType: 'RawMaterial', item: String(assignedItem._id) });
    assert.equal(assigned.status, 201);
  }
  const makeTx = (warehouse, record, day, movementType) => ({ itemType: 'RawMaterial', item: record._id, warehouse: warehouse._id, quantity: 1, movementType, beforeQuantity: 0, afterQuantity: 1, performedBy: users.super_admin._id, createdAt: new Date(`${day}T12:00:00Z`), updatedAt: new Date(`${day}T12:00:00Z`) });
  const [one, two, foreign] = await InventoryTransaction.create([makeTx(a, item, '2026-01-01', 'StockIn'), makeTx(b, low, '2026-01-02', 'StockOut'), { ...makeTx(c, hidden, '2026-01-03', 'StockIn'), quantity: 100 }]);
  await InventoryTransaction.collection.insertOne({ ...makeTx(a, item, '2026-01-04', 'StockIn'), warehouse: [a._id] });
  assert.equal((await request('/api/inventory/transactions')).status, 401);
  for (const role of ROLES) {
    const response = await request('/api/inventory/transactions', tokens[role.key]);
    if (['admin', 'super_admin'].includes(role.key)) assert.equal(response.status, 200, role.key);
    else if (['coordinator', 'engineer'].includes(role.key)) assert.equal(response.status, 403, role.key);
    else { assert.equal(response.status, 200, role.key); assert.equal(response.body.totalRecords, 0, role.key); }
    const company = ['admin', 'super_admin'].includes(role.key), establishedDenied = ['coordinator', 'engineer'].includes(role.key);
    for (const url of ['/api/inventory', '/api/inventory/audits', '/api/inventory/reorder-alerts', '/api/erp-dashboard/warehouse-summary', '/api/dashboard/monthly-report', '/api/dashboard/summary', '/api/dashboard/stock-overview', '/api/dashboard/low-stock-list', '/api/dashboard/recent-transactions']) {
      const result = await request(url, tokens[role.key]); assert.equal(result.status, establishedDenied ? 403 : 200, `${role.key} ${url}`);
      if (!company && !establishedDenied) {
        if (Array.isArray(result.body.data)) assert.equal(result.body.data.length, 0, `${role.key} ${url} rows`);
        if (result.body.totalRecords !== undefined) assert.equal(result.body.totalRecords, 0, `${role.key} ${url} count`);
        if (url === '/api/dashboard/summary') assert.equal(result.body.data.totalStockQuantity + result.body.data.totalItems + result.body.data.transactionCount, 0, role.key);
        if (url === '/api/dashboard/stock-overview') assert.equal(result.body.data.totalQuantity + result.body.data.totalItems, 0, role.key);
      }
    }
    for (const url of [`/api/inventory/warehouse/${a._id}`, `/api/inventory/RawMaterial/${item._id}`]) assert.equal((await request(url, tokens[role.key])).status, company ? 200 : establishedDenied ? 403 : 404, `${role.key} ${url}`);
    if (!['admin', 'super_admin'].includes(role.key)) for (const [url, moduleKey, field] of [['stock-in', 'inventory_stock', 'quantity'], ['stock-out', 'inventory_stock', 'quantity'], ['audit', 'stock_adjustment', 'physicalQuantity']]) {
      const body = { itemType: 'RawMaterial', item: String(item._id), warehouse: String(a._id), [field]: 1, reason: 'Fixture', requestId: crypto.randomUUID() };
      const mutation = await request(`/api/inventory/${url}`, tokens[role.key], 'POST', body);
      const canCreate = getPermissionDecision(registry, role.key, moduleKey, 'create');
      assert.equal(mutation.status, ['coordinator', 'engineer'].includes(role.key) || !canCreate ? 403 : 404, `${role.key}/${url}`);
    }
  }
  const legacyUsers = {};
  for (const [index, label] of ['Super Admin', 'Admin', 'Coordinator', 'Engineer'].entries()) {
    const email = `legacy${index}@example.test`; const account = await User.create({ name: `Legacy ${index}`, email, password: 'FixturePassword123', phoneNum: '000', role: label }); legacyUsers[label] = { account, email };
    const logged = await request('/api/auth/login', null, 'POST', { email, password: 'FixturePassword123' }); assert.equal(logged.status, 200, label);
    assert.equal((await request('/api/auth/permissions', logged.body.token)).body.data.inventoryScope, index < 2 ? 'company_wide' : 'unavailable', label);
    for (const url of ['/api/inventory', '/api/inventory/transactions', '/api/inventory/audits', '/api/inventory/reorder-alerts', `/api/inventory/warehouse/${a._id}`, `/api/inventory/RawMaterial/${item._id}`, '/api/erp-dashboard/warehouse-summary', '/api/dashboard/monthly-report', '/api/dashboard/summary', '/api/dashboard/stock-overview', '/api/dashboard/low-stock-list', '/api/dashboard/recent-transactions']) assert.equal((await request(url, logged.body.token)).status, index < 2 ? 200 : 403, `${label} ${url}`);
  }
  const member = (warehouse) => `/api/warehouses/${warehouse._id}/members/${user._id}`;
  for (const warehouse of [a, b]) assert.equal((await request(member(warehouse), root, 'PUT', {})).status, 200);
  let token = await login('inventory_store_manager');
  const page = await request('/api/inventory/transactions?limit=1&page=1', token); assert.equal(page.status, 200); assert.equal(page.body.totalRecords, 2); assert.equal(page.body.data.length, 1); assert.equal(page.body.data[0]._id, String(two._id));
  assert.equal(page.body.data[0].item.costPrice, undefined); assert.equal(page.body.data[0].performedBy, undefined);
  assert.equal((await request('/api/inventory/transactions?limit=1&page=2', token)).body.data[0]._id, String(one._id));
  assert.equal((await request('/api/inventory/transactions?sort=oldest', token)).body.data[0]._id, String(one._id));
  assert.equal((await request('/api/inventory/transactions?movementType=StockOut', token)).body.totalRecords, 1);
  assert.equal((await request('/api/inventory/transactions?fromDate=2026-01-02&toDate=2026-01-02', token)).body.totalRecords, 1);
  assert.equal((await request('/api/inventory/transactions?search=Hidden', token)).body.totalRecords, 0);
  assert.equal((await request(`/api/inventory/transactions?item=${item._id}`, token)).body.totalRecords, 1);
  assert.equal((await request(`/api/inventory/transactions/${foreign._id}`, token)).status, 404);
  assert.equal((await request(`/api/inventory/transactions/${one._id}`, token)).status, 200);
  for (const query of ['warehouse=not-an-id', `warehouse=${a._id}&warehouse=${c._id}`, 'role=admin', 'fromDate=2026-02-31', 'sort=forged']) assert.equal((await request(`/api/inventory/transactions?${query}`, token)).status, 400, query);
  const alerts = await request('/api/inventory/reorder-alerts', token); assert.equal(alerts.status, 200); assert.equal(alerts.body.totalRecords, 2);
  assert.equal(alerts.body.data.find((row) => row.item._id === String(item._id)).quantity, 2);
  assert.equal(alerts.body.data.find((row) => row.item._id === String(low._id)).stockStatus, 'Out of Stock');
  assert.equal((await request(`/api/inventory/reorder-alerts?warehouse=${c._id}`, token)).body.totalRecords, 0);
  assert.equal((await request('/api/inventory/reorder-alerts?stockStatus=Out%20of%20Stock', token)).body.totalRecords, 1);
  assert.equal((await request('/api/inventory/reorder-alerts?search=Hidden', token)).body.totalRecords, 0);
  assert.equal((await request('/api/inventory/reorder-alerts?search=Unlinked', token)).body.totalRecords, 0);
  assert.equal((await request('/api/inventory/reorder-alerts?role=admin', token)).status, 400);
  const overview = await request('/api/inventory?limit=1&page=1', token); assert.equal(overview.status, 200); assert.equal(overview.body.totalRecords, 3); assert.equal(overview.body.data.length, 1);
  assert.equal((await request('/api/inventory?stockStatus=Out%20of%20Stock', token)).body.totalRecords, 1);
  assert.equal((await request('/api/inventory?search=Hidden', token)).body.totalRecords, 0);
  assert.equal((await request('/api/inventory?page=1&page=2', token)).status, 400);
  for (const url of [
    `/api/inventory?warehouse=${a._id}&warehouse=${c._id}`,
    `/api/inventory/reorder-alerts?warehouse=${a._id}&warehouse=${c._id}`,
    `/api/inventory/audits?warehouse=${a._id}&warehouse=${c._id}`,
    `/api/inventory/warehouse/${a._id}?limit=1&limit=2`,
    '/api/dashboard/low-stock-list?page=1&page=2',
    '/api/dashboard/recent-transactions?warehouse=forged',
  ]) assert.equal((await request(url, token)).status, 400, url);
  assert.equal((await request(`/api/inventory?warehouse=${c._id}`, token)).body.totalRecords, 0);
  assert.equal((await request(`/api/inventory/audits?warehouse=${c._id}`, token)).body.totalRecords, 0);
  const stats = await request('/api/dashboard/stock-overview', token); assert.equal(stats.status, 200); assert.deepEqual(stats.body.data, { totalItems: 2, inStock: 0, lowStock: 1, outOfStock: 1, totalQuantity: 2 });
  const dashboard = await request('/api/dashboard/summary', token); assert.equal(dashboard.status, 200); assert.equal(dashboard.body.data.totalItems, 2); assert.equal(dashboard.body.data.totalStockQuantity, 2); assert.equal(dashboard.body.data.lowStockCount, 1); assert.equal(dashboard.body.data.transactionCount, 2);
  const lowList = await request('/api/dashboard/low-stock-list?limit=1', token); assert.equal(lowList.status, 200); assert.equal(lowList.body.totalRecords, dashboard.body.data.lowStockCount); assert.equal(lowList.body.data[0].itemName, 'Visible material');
  const recent = await request('/api/dashboard/recent-transactions', token); assert.equal(recent.status, 200); assert.equal(recent.body.data.length, 2); assert.ok(recent.body.data.every((row) => row.performedBy === undefined && row.itemName !== 'Hidden material'));
  assert.equal((await request('/api/dashboard/summary?warehouse=forged', token)).status, 400);
  assert.equal((await request('/api/dashboard/inventory', token)).status, 403); assert.equal((await request('/api/erp-dashboard/summary', token)).status, 403);
  const warehouseDetail = await request(`/api/inventory/warehouse/${a._id}`, token); assert.equal(warehouseDetail.status, 200); assert.equal(warehouseDetail.body.data.length, 1); assert.equal(warehouseDetail.body.data[0].item.costPrice, undefined); assert.equal(warehouseDetail.body.data[0].warehouse.contactNumber, undefined);
  assert.equal((await request(`/api/inventory/warehouse/${c._id}`, token)).status, 404);
  const itemDetail = await request(`/api/inventory/RawMaterial/${item._id}`, token); assert.equal(itemDetail.status, 200); assert.equal(itemDetail.body.data.length, 2); assert.ok(itemDetail.body.data.every((row) => row.warehouse._id !== String(c._id)));
  const detailPage = await request(`/api/inventory/RawMaterial/${item._id}?limit=1&page=2`, token); assert.equal(detailPage.status, 200); assert.equal(detailPage.body.totalRecords, 2); assert.equal(detailPage.body.data.length, 1);
  assert.equal((await request(`/api/inventory/RawMaterial/${hidden._id}`, token)).status, 404);
  assert.equal((await request(`/api/inventory/RawMaterial/${item._id}?role=admin`, token)).status, 400);
  const summary = await request('/api/erp-dashboard/warehouse-summary', token); assert.equal(summary.status, 200); assert.equal(summary.body.data.length, 2); assert.equal(summary.body.data.reduce((sum, row) => sum + row.totalQuantity, 0), 2); assert.ok(summary.body.data.every((row) => row.warehouseId !== String(c._id)));
  assert.equal((await request('/api/erp-dashboard/warehouse-summary?warehouse=forged', token)).status, 400);
  const monthly = await request('/api/dashboard/monthly-report', token); assert.equal(monthly.status, 200); assert.ok(monthly.body.data.reduce((sum, row) => sum + row.stockIn + row.stockOut, 0) <= 2);
  const now = new Date();
  await InventoryTransaction.create([{ ...makeTx(a, item, '2026-01-01', 'StockIn'), quantity: 2, createdAt: now, updatedAt: now }, { ...makeTx(c, hidden, '2026-01-03', 'StockIn'), quantity: 100, createdAt: now, updatedAt: now }]);
  const monthlyAfter = await request('/api/dashboard/monthly-report', token); assert.equal(monthlyAfter.status, 200);
  assert.equal(monthlyAfter.body.data.reduce((sum, row) => sum + row.stockIn + row.stockOut, 0), monthly.body.data.reduce((sum, row) => sum + row.stockIn + row.stockOut, 0) + 2);
  const top = await request('/api/dashboard/top-materials', token); assert.equal(top.status, 200); assert.ok(top.body.data.every((row) => row.itemName !== 'Hidden material')); assert.equal(top.body.data.find((row) => row.itemName === 'Visible material').totalMoved, 3);
  assert.equal((await request('/api/dashboard/top-materials?warehouse=forged', token)).status, 400);
  assert.equal((await request('/api/dashboard/monthly-report?warehouse=forged', token)).status, 400);
  assert.equal((await request('/api/stock-movements', token)).status, 403);
  assert.equal((await request(member(b), root, 'DELETE')).status, 200);
  assert.equal((await request('/api/inventory/transactions', token)).status, 401); token = await login('inventory_store_manager');
  assert.equal((await request('/api/inventory/transactions', token)).body.totalRecords, 2);
  assert.equal((await request('/api/inventory/reorder-alerts', token)).body.data[0].quantity, 1);
  assert.equal((await request(`/api/inventory/warehouse/${b._id}`, token)).status, 404);
  assert.equal((await request('/api/erp-dashboard/warehouse-summary', token)).body.data.length, 1);
  const stock = { itemType: 'RawMaterial', item: String(item._id), warehouse: String(a._id), quantity: 4, requestId: crypto.randomUUID() };
  assert.equal((await request('/api/inventory/stock-in', token, 'POST', { ...stock, warehouse: String(c._id) })).status, 404);
  assert.equal((await request('/api/inventory/stock-in', token, 'POST', { ...stock, item: String(new mongoose.Types.ObjectId()) })).status, 404);
  assert.equal((await request('/api/inventory/stock-in', token, 'POST', { ...stock, quantity: -1 })).status, 400);
  assert.equal((await request('/api/inventory/stock-in', token, 'POST', { ...stock, referenceType: 'GRN', referenceId: 'forged' })).status, 400);
  await Category.updateOne({ _id: category._id }, { $set: { status: 'Inactive' } }); assert.equal((await request('/api/inventory/stock-in', token, 'POST', stock)).status, 404);
  await Category.updateOne({ _id: category._id }, { $set: { status: 'Active' } });
  await Unit.updateOne({ _id: unit._id }, { $set: { status: 'Inactive' } }); assert.equal((await request('/api/inventory/stock-in', token, 'POST', stock)).status, 404);
  await Unit.updateOne({ _id: unit._id }, { $set: { status: 'Active' } });
  assert.equal((await request('/api/inventory/stock-in', token, 'POST', { ...stock, item: String(low._id) })).status, 404);
  assert.equal((await request('/api/inventory/stock-in', token, 'POST', { ...stock, item: String(unlinked._id) })).status, 404);
  const concurrentInbound = await Promise.all([request('/api/inventory/stock-in', token, 'POST', stock), request('/api/inventory/stock-in', token, 'POST', stock)]);
  assert.deepEqual(concurrentInbound.map((row) => row.status), [201, 201]); assert.equal(concurrentInbound.filter((row) => row.body.data.replayed).length, 1);
  const replay = await request('/api/inventory/stock-in', token, 'POST', stock); assert.equal(replay.status, 201); assert.equal(replay.body.data.replayed, true);
  assert.equal((await request('/api/inventory/stock-in', token, 'POST', { ...stock, quantity: 3 })).status, 409);
  assert.equal((await InventoryBalance.findOne({ item: item._id, warehouse: a._id })).quantity, 5);
  const out = { itemType: 'RawMaterial', item: String(item._id), warehouse: String(a._id), quantity: 2, requestId: crypto.randomUUID() };
  const same = await Promise.all([request('/api/inventory/stock-out', token, 'POST', out), request('/api/inventory/stock-out', token, 'POST', out)]);
  assert.deepEqual(same.map((row) => row.status), [201, 201]); assert.equal(same.filter((row) => row.body.data.replayed).length, 1);
  assert.equal((await request('/api/inventory/stock-out', token, 'POST', { ...out, quantity: 99, requestId: crypto.randomUUID() })).status, 409);
  const concurrent = await Promise.all([0, 1].map(() => request('/api/inventory/stock-out', token, 'POST', { ...out, quantity: 2, requestId: crypto.randomUUID() })));
  assert.deepEqual(concurrent.map((row) => row.status).sort(), [201, 409]);
  assert.equal((await InventoryBalance.findOne({ item: item._id, warehouse: a._id })).quantity, 1);
  const adjustment = { itemType: 'RawMaterial', item: String(item._id), warehouse: String(a._id), physicalQuantity: 0, reason: 'Counted', requestId: crypto.randomUUID() };
  assert.equal((await request('/api/inventory/audit', token, 'POST', { ...adjustment, reason: '' })).status, 400);
  const duplicateAdjustments = await Promise.all([request('/api/inventory/audit', token, 'POST', adjustment), request('/api/inventory/audit', token, 'POST', adjustment)]);
  assert.deepEqual(duplicateAdjustments.map((row) => row.status), [201, 201]); assert.equal(duplicateAdjustments.filter((row) => row.body.data.replayed).length, 1);
  assert.equal(await InventoryAudit.countDocuments(), 1); assert.equal((await InventoryBalance.findOne({ item: item._id, warehouse: a._id })).quantity, 0);
  assert.equal((await request('/api/inventory/audits', token)).body.totalRecords, 1);
  const competingAudit = { ...adjustment, physicalQuantity: 7, requestId: crypto.randomUUID() };
  const competingIn = { ...stock, quantity: 1, requestId: crypto.randomUUID() };
  const competingResults = await Promise.all([request('/api/inventory/audit', token, 'POST', competingAudit), request('/api/inventory/stock-in', token, 'POST', competingIn)]);
  assert.deepEqual(competingResults.map((row) => row.status), [201, 201]);
  const auditedFrom = competingResults[0].body.data.audit.systemQuantity;
  assert.ok([0, 1].includes(auditedFrom)); assert.equal((await InventoryBalance.findOne({ item: item._id, warehouse: a._id })).quantity, auditedFrom === 0 ? 8 : 7);
  assert.equal((await request('/api/inventory/audit', token, 'POST', { ...adjustment, requestId: crypto.randomUUID() })).status, 201);
  const priorLedger = await InventoryTransaction.countDocuments(), priorReceipts = await InventoryMutationReceipt.countDocuments();
  let reached; const arrived = new Promise((resolve) => { reached = resolve; }); let release; const gate = new Promise((resolve) => { release = resolve; });
  const originalLock = User.findOneAndUpdate; let waiting = true;
  User.findOneAndUpdate = async function (...args) { if (waiting && args[0]?.role === 'inventory_store_manager' && args[1]?.$inc?.assignmentGuardVersion) { waiting = false; reached(); await gate; } return originalLock.apply(this, args); };
  let pending;
  try { pending = request('/api/inventory/stock-in', token, 'POST', { ...stock, requestId: crypto.randomUUID() }); await arrived; assert.equal((await request(member(a), root, 'DELETE')).status, 200); }
  finally { release(); }
  try { assert.equal((await pending).status, 401); } finally { User.findOneAndUpdate = originalLock; }
  assert.equal((await InventoryBalance.findOne({ item: item._id, warehouse: a._id })).quantity, 0);
  assert.equal(await InventoryTransaction.countDocuments(), priorLedger); assert.equal(await InventoryMutationReceipt.countDocuments(), priorReceipts);
  assert.equal((await request(member(a), root, 'PUT', {})).status, 200); token = await login('inventory_store_manager');
  const administrative = { itemType: 'RawMaterial', item: String(hidden._id), warehouse: String(c._id), quantity: 1 };
  assert.equal((await request('/api/inventory/stock-in', tokens.admin, 'POST', administrative)).status, 201);
  assert.equal((await request('/api/inventory/stock-out', tokens.admin, 'POST', administrative)).status, 201);
  assert.equal((await request('/api/inventory/transactions?search=Hidden', token)).body.totalRecords, 0);
  // Exercise each bounded role against its workbook actions with real memberships.
  for (const role of ROLES.filter((entry) => !['super_admin', 'admin', 'coordinator', 'engineer', 'inventory_store_manager'].includes(entry.key))) {
    const roleMember = (warehouse) => `/api/warehouses/${warehouse._id}/members/${users[role.key]._id}`;
    for (const warehouse of [a, b]) assert.equal((await request(roleMember(warehouse), root, 'PUT', {})).status, 200, role.key);
    const roleToken = await login(role.key);
    for (const url of ['/api/inventory', '/api/inventory/transactions', `/api/inventory/transactions/${two._id}`, '/api/inventory/audits', '/api/inventory/reorder-alerts', `/api/inventory/warehouse/${b._id}`, `/api/inventory/RawMaterial/${low._id}`, '/api/erp-dashboard/warehouse-summary', '/api/dashboard/monthly-report', '/api/dashboard/top-materials', '/api/dashboard/summary', '/api/dashboard/stock-overview', '/api/dashboard/low-stock-list', '/api/dashboard/recent-transactions']) assert.equal((await request(url, roleToken)).status, 200, `${role.key} ${url}`);
    assert.equal((await request(`/api/inventory/warehouse/${c._id}`, roleToken)).status, 404, role.key);
    assert.equal((await request(`/api/inventory/RawMaterial/${hidden._id}`, roleToken)).status, 404, role.key);
    const data = { itemType: 'RawMaterial', item: String(low._id), warehouse: String(b._id), reason: 'Role test' };
    const canStock = getPermissionDecision(registry, role.key, 'inventory_stock', 'create');
    for (const url of ['stock-in', 'stock-out']) assert.equal((await request(`/api/inventory/${url}`, roleToken, 'POST', { ...data, quantity: 1, requestId: crypto.randomUUID() })).status, canStock ? 201 : 403, `${role.key}/${url}`);
    const canAudit = getPermissionDecision(registry, role.key, 'stock_adjustment', 'create');
    assert.equal((await request('/api/inventory/audit', roleToken, 'POST', { ...data, physicalQuantity: 0, requestId: crypto.randomUUID() })).status, canAudit ? 201 : 403, `${role.key}/audit`);
    const canTransfer = getPermissionDecision(registry, role.key, 'stock_transfer', 'create');
    assert.equal((await request('/api/inventory/transfer', roleToken, 'POST', { itemType: 'RawMaterial', item: String(item._id), sourceWarehouse: String(b._id), destinationWarehouse: String(a._id), quantity: 0.01 })).status, canTransfer ? 201 : 403, `${role.key}/transfer`);
  }
  const beforePermissionBalance = (await InventoryBalance.findOne({ item: item._id, warehouse: a._id })).quantity;
  const beforePermissionLedger = await InventoryTransaction.countDocuments(), beforePermissionReceipts = await InventoryMutationReceipt.countDocuments();
  let reachedPermission; const permissionArrived = new Promise((resolve) => { reachedPermission = resolve; }); let releasePermission; const permissionGate = new Promise((resolve) => { releasePermission = resolve; });
  let permissionWaiting = true;
  User.findOneAndUpdate = async function (...args) { if (permissionWaiting && args[0]?.role === 'inventory_store_manager' && args[1]?.$inc?.assignmentGuardVersion) { permissionWaiting = false; reachedPermission(); await permissionGate; } return originalLock.apply(this, args); };
  let pendingPermission;
  try { pendingPermission = request('/api/inventory/stock-in', token, 'POST', { ...stock, requestId: crypto.randomUUID() }); await permissionArrived; assert.equal((await request('/api/auth/permissions/config/update', root, 'POST', { expectedVersion: 0, roleKey: 'inventory_store_manager', changes: [{ moduleKey: 'inventory_stock', actionKey: 'view', value: false }] })).status, 200); }
  finally { releasePermission(); }
  try { assert.equal((await pendingPermission).status, 401); } finally { User.findOneAndUpdate = originalLock; }
  assert.equal((await InventoryBalance.findOne({ item: item._id, warehouse: a._id })).quantity, beforePermissionBalance);
  assert.equal(await InventoryTransaction.countDocuments(), beforePermissionLedger); assert.equal(await InventoryMutationReceipt.countDocuments(), beforePermissionReceipts);
  assert.equal((await request('/api/inventory/transactions', token)).status, 401); token = await login('inventory_store_manager');
  assert.equal((await request('/api/inventory/transactions', token)).status, 403); assert.equal((await request('/api/inventory/reorder-alerts', token)).status, 403);
  assert.equal((await request(`/api/inventory/warehouse/${a._id}`, token)).status, 403); assert.equal((await request('/api/erp-dashboard/warehouse-summary', token)).status, 403);
  assert.equal((await request('/api/dashboard/monthly-report', token)).status, 403);
  assert.equal((await request('/api/dashboard/top-materials', token)).status, 403);
  assert.equal((await request('/api/dashboard/summary', token)).status, 403);
  assert.equal((await request('/api/auth/permissions/config/update', root, 'POST', { expectedVersion: 1, roleKey: 'inventory_store_manager', changes: [{ moduleKey: 'inventory_stock', actionKey: 'view', value: true }] })).status, 200);
  assert.equal((await request('/api/dashboard/summary', token)).status, 401); token = await login('inventory_store_manager');
  assert.equal((await request('/api/dashboard/summary', token)).status, 200);

  // Each override is published through the real configuration API; after
  // revocation the stale session must fail and each affected route must deny.
  const readRoutes = ['/api/inventory', '/api/inventory/transactions', `/api/inventory/transactions/${one._id}`, '/api/inventory/audits', '/api/inventory/reorder-alerts', `/api/inventory/warehouse/${a._id}`, `/api/inventory/RawMaterial/${item._id}`];
  const reportRoutes = ['/api/dashboard/summary', '/api/dashboard/stock-overview', '/api/dashboard/recent-transactions', '/api/dashboard/low-stock-list', '/api/dashboard/monthly-report', '/api/dashboard/top-materials', '/api/erp-dashboard/warehouse-summary'];
  const bodies = {
    '/api/inventory/stock-in': { ...stock, requestId: crypto.randomUUID() },
    '/api/inventory/stock-out': { ...out, quantity: 0.01, requestId: crypto.randomUUID() },
    '/api/inventory/audit': { ...adjustment, requestId: crypto.randomUUID() },
    '/api/inventory/transfer': { itemType: 'RawMaterial', item: String(item._id), sourceWarehouse: String(a._id), destinationWarehouse: String(b._id), quantity: 0.01 },
  };
  const writes = Object.keys(bodies);
  const cases = [
    ['inventory_stock', 'create', ['/api/inventory/stock-in', '/api/inventory/stock-out']],
    ['products', 'view', [...readRoutes, ...writes, '/api/dashboard/summary', '/api/dashboard/stock-overview', '/api/dashboard/recent-transactions', '/api/dashboard/low-stock-list', '/api/dashboard/top-materials']],
    ['product_categories', 'view', [...readRoutes, ...writes]],
    ['warehouse_store', 'view', [...readRoutes, ...writes, ...reportRoutes]],
    ['stock_adjustment', 'view', ['/api/inventory/audits', '/api/inventory/audit']],
    ['stock_adjustment', 'create', ['/api/inventory/audit']],
    ['stock_transfer', 'view', ['/api/inventory/transfer']],
    ['stock_transfer', 'create', ['/api/inventory/transfer']],
    ['dashboard', 'view', reportRoutes],
  ];
  let configurationVersion = 2;
  for (const [moduleKey, actionKey, endpoints] of cases) {
    assert.equal(getPermissionDecision(registry, 'inventory_store_manager', moduleKey, actionKey), true, `${moduleKey}:${actionKey}`);
    const update = (value) => request('/api/auth/permissions/config/update', root, 'POST', { expectedVersion: configurationVersion++, roleKey: 'inventory_store_manager', changes: [{ moduleKey, actionKey, value }] });
    assert.equal((await update(false)).status, 200, `${moduleKey}:${actionKey}:revoke`);
    assert.equal((await request('/api/auth/permissions', token)).status, 401);
    token = await login('inventory_store_manager');
    let snapshot = await request('/api/auth/permissions', token); assert.equal(snapshot.body.data.permissions.find((entry) => entry.moduleKey === moduleKey).decisions[actionKey], false);
    for (const endpoint of endpoints) assert.equal((await request(endpoint, token, bodies[endpoint] ? 'POST' : 'GET', bodies[endpoint])).status, 403, `${moduleKey}:${actionKey} ${endpoint}`);
    assert.equal((await update(true)).status, 200, `${moduleKey}:${actionKey}:restore`);
    assert.equal((await request('/api/auth/permissions', token)).status, 401);
    token = await login('inventory_store_manager'); snapshot = await request('/api/auth/permissions', token);
    assert.equal(snapshot.body.data.permissions.find((entry) => entry.moduleKey === moduleKey).decisions[actionKey], true);
    const probe = endpoints[0], restored = await request(probe, token, bodies[probe] ? 'POST' : 'GET', bodies[probe]);
    // B is still unassigned here: restored transfer grants reach the resource
    // guard, which must continue to reject the missing destination membership.
    assert.equal(restored.status, probe === '/api/inventory/transfer' ? 404 : bodies[probe] ? 201 : 200, `${moduleKey}:${actionKey}:restored ${probe}`);
  }

  // The bounded dashboard projection has no user-directory fields; revoking
  // directory access must not prevent an otherwise authorized scoped read.
  const directoryOverride = (roleKey, value) => request('/api/auth/permissions/config/update', root, 'POST', { expectedVersion: configurationVersion++, roleKey, changes: [{ moduleKey: 'user_management', actionKey: 'view', value }] });
  assert.equal((await directoryOverride('inventory_store_manager', false)).status, 200);
  assert.equal((await request('/api/dashboard/recent-transactions', token)).status, 401);
  token = await login('inventory_store_manager');
  const boundedRecent = await request('/api/dashboard/recent-transactions', token);
  assert.equal(boundedRecent.status, 200);
  assert.ok(boundedRecent.body.data.length > 0);
  assert.ok(boundedRecent.body.data.every((row) => row.performedBy === undefined && row.itemName !== 'Hidden material' && row.warehouse._id !== String(c._id)));
  assert.equal((await directoryOverride('inventory_store_manager', true)).status, 200);
  assert.equal((await request('/api/dashboard/recent-transactions', token)).status, 401);
  token = await login('inventory_store_manager');

  // The company-wide legacy projection populates users, so its directory
  // permission remains mandatory even for Admin.
  assert.equal((await directoryOverride('admin', false)).status, 200);
  assert.equal((await request('/api/dashboard/recent-transactions', tokens.admin)).status, 401);
  let adminToken = await login('admin');
  assert.equal((await request('/api/dashboard/recent-transactions', adminToken)).status, 403);
  assert.equal((await directoryOverride('admin', true)).status, 200);
  assert.equal((await request('/api/dashboard/recent-transactions', adminToken)).status, 401);
  adminToken = await login('admin');
  assert.equal((await request('/api/dashboard/recent-transactions', adminToken)).status, 200);

  // A retried transfer with the same key must not move inventory twice.
  assert.equal((await request(member(b), root, 'PUT', {})).status, 200); token = await login('inventory_store_manager');
  const transferBody = { itemType: 'RawMaterial', item: String(item._id), sourceWarehouse: String(b._id), destinationWarehouse: String(a._id), quantity: 0.01, requestId: crypto.randomUUID() };
  const beforeTransfer = (await InventoryBalance.findOne({ item: item._id, warehouse: b._id })).quantity;
  const beforeTransferLedger = await InventoryTransaction.countDocuments(), beforeTransferReceipts = await InventoryMutationReceipt.countDocuments();
  const firstTransfer = await request('/api/inventory/transfer', token, 'POST', transferBody), secondTransfer = await request('/api/inventory/transfer', token, 'POST', transferBody);
  assert.equal(firstTransfer.status, 201); assert.equal(secondTransfer.status, 201); assert.equal(firstTransfer.body.data.batchId, secondTransfer.body.data.batchId); assert.equal(secondTransfer.body.data.replayed, true);
  assert.equal((await InventoryBalance.findOne({ item: item._id, warehouse: b._id })).quantity.toFixed(6), (beforeTransfer - 0.01).toFixed(6));
  assert.equal(await InventoryTransaction.countDocuments(), beforeTransferLedger + 2); assert.equal(await InventoryMutationReceipt.countDocuments(), beforeTransferReceipts + 1);
  assert.equal((await request('/api/inventory/transfer', token, 'POST', { ...transferBody, quantity: 0.02 })).status, 409);
  const { requestId: omittedId, ...withoutId } = transferBody; assert.ok(omittedId);
  assert.equal((await request('/api/inventory/transfer', token, 'POST', withoutId, { addTransferId: false })).status, 400);

  // Stop at the transactional actor guard, mutate only a synthetic account,
  // then verify all mutation paths abort without any ledger/receipt change.
  const guardedCases = [
    ['/api/inventory/stock-in', { ...stock, requestId: crypto.randomUUID() }, { $inc: { sessionVersion: 1 } }],
    ['/api/inventory/stock-out', { ...out, quantity: 0.01, requestId: crypto.randomUUID() }, { $set: { isWork: false } }],
    ['/api/inventory/audit', { ...adjustment, requestId: crypto.randomUUID() }, { $set: { userDeleted: true } }],
    ['/api/inventory/transfer', transferBody, { $inc: { sessionVersion: 1 } }],
  ];
  for (const [endpoint, body, change] of guardedCases) {
    const oldBalance = (await InventoryBalance.findOne({ item: item._id, warehouse: a._id })).quantity;
    const oldLedger = await InventoryTransaction.countDocuments(), oldReceipts = await InventoryMutationReceipt.countDocuments();
    let signal; const arrivedGuard = new Promise((resolve) => { signal = resolve; }); let unlock; const guard = new Promise((resolve) => { unlock = resolve; }); let blocked = true;
    User.findOneAndUpdate = async function (...args) { if (blocked && args[0]?.role === 'inventory_store_manager' && args[1]?.$inc?.assignmentGuardVersion) { blocked = false; signal(); await guard; } return originalLock.apply(this, args); };
    let guarded;
    try { guarded = request(endpoint, token, 'POST', body); await arrivedGuard; await User.updateOne({ _id: user._id }, change); } finally { unlock(); }
    try { assert.equal((await guarded).status, 401, endpoint); } finally { User.findOneAndUpdate = originalLock; }
    assert.equal((await InventoryBalance.findOne({ item: item._id, warehouse: a._id })).quantity, oldBalance, endpoint);
    assert.equal(await InventoryTransaction.countDocuments(), oldLedger, endpoint); assert.equal(await InventoryMutationReceipt.countDocuments(), oldReceipts, endpoint);
    await User.updateOne({ _id: user._id }, { $set: { isWork: true, userDeleted: false } }); token = await login('inventory_store_manager');
  }

  // For every canonical role, remove and restore the common Inventory view
  // action through the real versioned editor. A grant never supplies scope.
  let editor = root;
  for (const key of ['coordinator', 'engineer']) for (const warehouse of [a, b]) {
    assert.equal((await request(`/api/warehouses/${warehouse._id}/members/${users[key]._id}`, editor, 'PUT', {})).status, 200);
  }
  const publish = async (roleKey, moduleKey, actionKey, value) => {
    const result = await request('/api/auth/permissions/config/update', editor, 'POST', { expectedVersion: configurationVersion, roleKey, changes: [{ moduleKey, actionKey, value }] });
    assert.equal(result.status, 200, `${roleKey}:${moduleKey}:${actionKey}:${value}`); configurationVersion++;
    // Editing Super Admin invalidates the editor's own synthetic session.
    if (roleKey === 'super_admin') editor = await login('super_admin');
  };
  const commonReads = ['/api/inventory', '/api/inventory/transactions', `/api/inventory/transactions/${one._id}`, '/api/inventory/reorder-alerts', `/api/inventory/warehouse/${a._id}`, `/api/inventory/RawMaterial/${item._id}`, '/api/dashboard/summary', '/api/dashboard/stock-overview', '/api/dashboard/low-stock-list', '/api/dashboard/recent-transactions', '/api/dashboard/top-materials', '/api/dashboard/monthly-report', '/api/erp-dashboard/warehouse-summary'];
  for (const role of ROLES) {
    let roleToken = await login(role.key);
    await publish(role.key, 'inventory_stock', 'view', false);
    assert.equal((await request('/api/inventory', roleToken)).status, 401, `${role.key}:stale`);
    roleToken = await login(role.key);
    for (const endpoint of commonReads) assert.equal((await request(endpoint, roleToken)).status, 403, `${role.key}:revoked:${endpoint}`);
    await publish(role.key, 'inventory_stock', 'view', true);
    assert.equal((await request('/api/inventory', roleToken)).status, 401, `${role.key}:restore-stale`);
    roleToken = await login(role.key);
    assert.equal((await request('/api/inventory', roleToken)).status, ['coordinator', 'engineer'].includes(role.key) ? 403 : 200, `${role.key}:restored-scope`);
  }

  // Remove each baseline-granted create action for each applicable role,
  // then restore and exercise the route; the scope fence still denies
  // Coordinator even when its workbook action is granted.
  for (const [moduleKey, endpoints] of [
    ['inventory_stock', ['/api/inventory/stock-in', '/api/inventory/stock-out']],
    ['stock_adjustment', ['/api/inventory/audit']],
    ['stock_transfer', ['/api/inventory/transfer']],
  ]) for (const role of ROLES.filter((entry) => getPermissionDecision(registry, entry.key, moduleKey, 'create'))) {
    let roleToken = await login(role.key);
    await publish(role.key, moduleKey, 'create', false);
    assert.equal((await request('/api/auth/permissions', roleToken)).status, 401, `${role.key}:${moduleKey}:stale`);
    roleToken = await login(role.key);
    const makeBody = (endpoint) => endpoint === '/api/inventory/transfer'
      ? { itemType: 'RawMaterial', item: String(item._id), sourceWarehouse: String(a._id), destinationWarehouse: String(b._id), quantity: 0.001 }
      : endpoint === '/api/inventory/audit'
        ? { itemType: 'RawMaterial', item: String(item._id), warehouse: String(a._id), physicalQuantity: 1, reason: 'Synthetic count', requestId: crypto.randomUUID() }
        : { itemType: 'RawMaterial', item: String(item._id), warehouse: String(a._id), quantity: 1, requestId: crypto.randomUUID() };
    for (const endpoint of endpoints) assert.equal((await request(endpoint, roleToken, 'POST', makeBody(endpoint))).status, 403, `${role.key}:${endpoint}:revoked`);
    await publish(role.key, moduleKey, 'create', true);
    assert.equal((await request('/api/auth/permissions', roleToken)).status, 401, `${role.key}:${moduleKey}:restore-stale`);
    roleToken = await login(role.key);
    for (const endpoint of endpoints) assert.equal((await request(endpoint, roleToken, 'POST', makeBody(endpoint))).status, role.key === 'coordinator' ? 403 : 201, `${role.key}:${endpoint}:restored`);
  }

  // Legacy representations preserve the same company/scope policies even
  // when Coordinator and Engineer have persisted synthetic memberships.
  for (const label of ['Coordinator', 'Engineer']) for (const warehouse of [a, b]) {
    assert.equal((await request(`/api/warehouses/${warehouse._id}/members/${legacyUsers[label].account._id}`, editor, 'PUT', {})).status, 200);
  }
  for (const label of ['Super Admin', 'Admin', 'Coordinator', 'Engineer']) {
    const logged = await request('/api/auth/login', null, 'POST', { email: legacyUsers[label].email, password: 'FixturePassword123' }); assert.equal(logged.status, 200, label);
    for (const [endpoint, body] of [
      ['/api/inventory/stock-in', { itemType: 'RawMaterial', item: String(item._id), warehouse: String(a._id), quantity: 1, requestId: crypto.randomUUID() }],
      ['/api/inventory/stock-out', { itemType: 'RawMaterial', item: String(item._id), warehouse: String(a._id), quantity: 1, requestId: crypto.randomUUID() }],
      ['/api/inventory/audit', { itemType: 'RawMaterial', item: String(item._id), warehouse: String(a._id), physicalQuantity: 1, reason: 'Synthetic count', requestId: crypto.randomUUID() }],
      ['/api/inventory/transfer', { itemType: 'RawMaterial', item: String(item._id), sourceWarehouse: String(a._id), destinationWarehouse: String(b._id), quantity: 0.001 }],
    ]) assert.equal((await request(endpoint, logged.body.token, 'POST', body)).status, ['Coordinator', 'Engineer'].includes(label) ? 403 : 201, `${label}:${endpoint}`);
  }
});
