// Destructive only to the exact, independently verified disposable test target.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const Role = require('../models/Role');
const Registry = require('../models/PermissionRegistry');
const Category = require('../models/Category');
const Unit = require('../models/Unit');
const RawMaterial = require('../models/RawMaterial');
const Vendor = require('../models/Vendor');
const Warehouse = require('../models/Warehouse');
const PurchaseOrder = require('../models/PurchaseOrder');
const { buildRegistryFromWorkbook } = require('../services/rbacRegistryService');
const URI = 'mongodb://127.0.0.1:39284/codex-rbac14-lifecycle-test?replicaSet=codexRbac14Lifecycle';
const DIR = path.resolve(__dirname, '../../.tmp-rbac14-lifecycle-39284').toLowerCase();

test('direct PO HTTP requests cannot forge related lines or received stock', async (t) => {
  const pid = Number(process.env.RBAC14_LIFECYCLE_PID);
  if (process.env.RBAC14_LIFECYCLE_URI !== URI || !Number.isSafeInteger(pid) || pid <= 0) throw Error('Refusing non-disposable target');
  await mongoose.connect(URI, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 8000 });
  let verified = false; let server; const oldSecret = process.env.JWT_SECRET; process.env.JWT_SECRET = 'synthetic-direct-po-test';
  t.after(async () => { try { if (server) await new Promise((resolve) => server.close(resolve)); if (verified && mongoose.connection.name === 'codex-rbac14-lifecycle-test') await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); if (oldSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = oldSecret; } });
  const admin = mongoose.connection.db.admin(); const status = await admin.serverStatus(); const options = (await admin.command({ getCmdLineOpts: 1 })).parsed; const hello = await admin.command({ hello: 1 });
  if (status.pid !== pid || options.net?.port !== 39284 || options.replication?.replSet !== 'codexRbac14Lifecycle' || path.resolve(options.storage?.dbPath || '').toLowerCase() !== DIR || hello.setName !== 'codexRbac14Lifecycle' || !hello.isWritablePrimary || mongoose.connection.name !== 'codex-rbac14-lifecycle-test') throw Error('Unsafe replica identity');
  assert.equal((await mongoose.connection.db.listCollections({}, { nameOnly: true }).toArray()).length, 0); verified = true;
  const registry = { ...buildRegistryFromWorkbook(), active: true }; await Registry.create(registry);
  await Role.insertMany(registry.roles.map((role) => ({ ...role, active: true, registryVersion: registry.version, sourceChecksum: registry.source.checksum })));
  const users = await User.create([{ name: 'Synthetic root', email: 'root@example.test', password: 'FixturePassword123', phoneNum: '000', role: 'super_admin' }, { name: 'Synthetic bounded', email: 'bounded@example.test', password: 'FixturePassword123', phoneNum: '000', role: 'purchase_manager' }]);
  const category = await Category.create({ name: 'Synthetic category' }); const unit = await Unit.create({ name: 'Synthetic unit' });
  const material = await RawMaterial.create({ materialCode: 'DIRECT-TEST', materialName: 'Synthetic material', category: category._id, unit: unit._id });
  const vendor = await Vendor.create({ vendorCode: 'DIRECT-TEST', vendorName: 'Synthetic vendor', email: 'vendor@example.test' });
  const warehouse = await Warehouse.create({ warehouseCode: 'DIRECT-TEST', warehouseName: 'Synthetic warehouse', location: 'Test' });
  const app = express(); app.use(express.json()); app.use('/api/auth', require('../routes/auth')); app.use('/api/purchase-orders', require('../routes/purchaseOrderRoutes'));
  server = await new Promise((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (url, method, body, token) => { const result = await fetch(base + url, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: result.status, body: await result.json() }; };
  const login = async (user) => { const result = await request('/api/auth/login', 'POST', { email: user.email, password: 'FixturePassword123' }); assert.equal(result.status, 200); return result.body.token; };
  const root = await login(users[0]), bounded = await login(users[1]);
  const line = { itemType: 'RawMaterial', item: String(material._id), quantity: 1 };
  const body = { poNumber: 'DIRECT-TEST-PO', vendorId: String(vendor._id), warehouseId: String(warehouse._id), items: [line] };
  assert.equal((await request('/api/purchase-orders', 'POST', body)).status, 401);
  assert.equal((await request('/api/purchase-orders', 'POST', body, bounded)).status, 403);
  for (const field of ['_id', 'sourcePR', 'sourcePRLine', 'sourceRFQ', 'sourceRFQLine', 'sourceQuotation', 'receivedQuantity']) {
    const forged = { ...body, items: [{ ...line, [field]: field === 'receivedQuantity' ? 1 : String(new mongoose.Types.ObjectId()) }] };
    assert.equal((await request('/api/purchase-orders', 'POST', forged, root)).status, 400, field);
  }
  for (const bad of [{ ...line, _id: null }, { ...line, itemType: 'constructor' }, { ...line, item: [line.item] }, { ...line, item: String(new mongoose.Types.ObjectId()) }]) assert.equal((await request('/api/purchase-orders', 'POST', { ...body, items: [bad] }, root)).status, 400);
  assert.equal((await request('/api/purchase-orders', 'POST', { ...body, vendorId: String(new mongoose.Types.ObjectId()) }, root)).status, 400);
  assert.equal((await request('/api/purchase-orders', 'POST', { ...body, warehouseId: String(new mongoose.Types.ObjectId()) }, root)).status, 400);
  assert.equal(await PurchaseOrder.countDocuments(), 0);
  const created = await request('/api/purchase-orders', 'POST', { ...body, status: 'APPROVED', sourceRFQ: String(new mongoose.Types.ObjectId()) }, root);
  assert.equal(created.status, 201); assert.equal(created.body.data.status, 'DRAFT'); assert.equal(created.body.data.sourceRFQ, null); assert.equal(created.body.data.items[0].receivedQuantity, 0);
  assert.equal(await PurchaseOrder.countDocuments(), 1);
});
