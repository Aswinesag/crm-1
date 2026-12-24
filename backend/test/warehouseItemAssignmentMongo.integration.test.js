// Destructive only to the exact independently verified disposable test target.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const express = require('express');
const User = require('../models/User');
const Role = require('../models/Role');
const Registry = require('../models/PermissionRegistry');
const Warehouse = require('../models/Warehouse');
const Assignment = require('../models/WarehouseItemAssignment');
const Category = require('../models/Category');
const Brand = require('../models/Brand');
const Product = require('../models/Product');
const Unit = require('../models/Unit');
const RawMaterial = require('../models/RawMaterial');
const Balance = require('../models/InventoryBalance');
const Transaction = require('../models/InventoryTransaction');
const Receipt = require('../models/InventoryMutationReceipt');
const Vendor = require('../models/Vendor');
const PurchaseOrder = require('../models/PurchaseOrder');
const GRN = require('../models/grn/grnModel');
const PurchaseBill = require('../models/PurchaseBill');
const AccountsPayable = require('../models/AccountsPayable');
const Invoice = require('../models/Invoice');
const Subscription = require('../models/Subscription');
const { buildRegistryFromWorkbook } = require('../services/rbacRegistryService');
const URI = 'mongodb://127.0.0.1:39284/codex-rbac14-lifecycle-test?replicaSet=codexRbac14Lifecycle';
const DIR = path.resolve(__dirname, '../../.tmp-rbac14-lifecycle-39284').toLowerCase();

test('assignment management and first Stock In use trusted persisted relationships', async (t) => {
  const pid = Number(process.env.RBAC14_LIFECYCLE_PID);
  if (process.env.RBAC14_LIFECYCLE_URI !== URI || !Number.isSafeInteger(pid) || pid <= 0) throw Error('Refusing non-disposable target');
  await mongoose.connect(URI, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 8000 });
  let verified = false; let server; const oldSecret = process.env.JWT_SECRET; process.env.JWT_SECRET = 'synthetic-assignment-test';
  t.after(async () => { try { if (server) await new Promise((resolve) => server.close(resolve)); if (verified && mongoose.connection.name === 'codex-rbac14-lifecycle-test') await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); if (oldSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = oldSecret; } });
  const admin = mongoose.connection.db.admin(), status = await admin.serverStatus(), options = (await admin.command({ getCmdLineOpts: 1 })).parsed, hello = await admin.command({ hello: 1 });
  if (status.pid !== pid || options.net?.port !== 39284 || options.replication?.replSet !== 'codexRbac14Lifecycle' || path.resolve(options.storage?.dbPath || '').toLowerCase() !== DIR || hello.setName !== 'codexRbac14Lifecycle' || !hello.isWritablePrimary || mongoose.connection.name !== 'codex-rbac14-lifecycle-test') throw Error('Unsafe replica identity');
  assert.equal((await mongoose.connection.db.listCollections({}, { nameOnly: true }).toArray()).length, 0); verified = true;
  const registry = { ...buildRegistryFromWorkbook(), active: true }; await Registry.create(registry);
  await Role.insertMany(registry.roles.map((role) => ({ ...role, active: true, registryVersion: registry.version, sourceChecksum: registry.source.checksum })));
  const [root, bounded, adminUser] = await User.create([{ name: 'Root fixture', email: 'root@example.test', password: 'FixturePassword123', phoneNum: '000', role: 'super_admin' }, { name: 'Warehouse fixture', email: 'warehouse@example.test', password: 'FixturePassword123', phoneNum: '000', role: 'inventory_store_manager' }, { name: 'Admin fixture', email: 'admin@example.test', password: 'FixturePassword123', phoneNum: '000', role: 'admin' }]);
  const warehouse = await Warehouse.create({ warehouseCode: 'ASSIGN-A', warehouseName: 'Assignment A', location: 'fixture' });
  const foreign = await Warehouse.create({ warehouseCode: 'ASSIGN-B', warehouseName: 'Assignment B', location: 'fixture' });
  const inactiveWarehouse = await Warehouse.create({ warehouseCode: 'ASSIGN-X', warehouseName: 'Inactive warehouse', location: 'fixture', status: 'Inactive' });
  const category = await Category.create({ name: 'Assignment category' }), unit = await Unit.create({ name: 'Assignment unit' });
  const item = await RawMaterial.create({ materialCode: 'ASSIGN-R', materialName: 'Assignment item', category: category._id, unit: unit._id, reorderLevel: 5 });
  const inactive = await RawMaterial.create({ materialCode: 'ASSIGN-I', materialName: 'Inactive item', category: category._id, unit: unit._id, status: 'Inactive' });
  await Balance.collection.createIndex({ itemType: 1, item: 1, warehouse: 1 }, { unique: true });
  const app = express(); app.use(express.json()); app.use('/api/auth', require('../routes/auth')); app.use('/api/warehouses', require('../routes/warehouseRoutes')); app.use('/api/inventory', require('../routes/inventoryRoutes')); app.use('/api/vendors', require('../routes/vendor/vendorRoutes')); app.use('/api/product-settings', require('../routes/productSettingRoutes')); app.use('/api/grns', require('../routes/grnRoutes')); app.use('/api/purchase-bills', require('../routes/purchaseBillRoutes')); app.use('/api/invoices', require('../routes/invoiceRoutes')); app.use('/api', require('../routes/productMasterRoutes'));
  server = await new Promise((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); }); const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (url, token, method = 'GET', body) => { const result = await fetch(base + url, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: result.status, body: await result.json() }; };
  const login = async (user) => { const result = await request('/api/auth/login', null, 'POST', { email: user.email, password: 'FixturePassword123' }); assert.equal(result.status, 200); return result.body.token; };
  const rootToken = await login(root); let boundedToken = await login(bounded);
  const prefix = `/api/warehouses/${warehouse._id}/items`, identity = `${prefix}/RawMaterial/${item._id}`;
  const body = { itemType: 'RawMaterial', item: String(item._id) };
  assert.equal((await request(prefix, null, 'POST', body)).status, 401);
  assert.equal((await request(prefix, boundedToken, 'POST', body)).status, 403);
  assert.equal((await request(`${prefix}`, rootToken, 'POST', { ...body, createdBy: String(bounded._id) })).status, 400);
  assert.equal((await request(`${prefix}`, rootToken, 'POST', { ...body, itemType: 'constructor' })).status, 400);
  assert.equal((await request(`${prefix}`, rootToken, 'POST', { ...body, item: 'not-an-id' })).status, 400);
  assert.equal((await request(`${prefix}`, rootToken, 'POST', { ...body, item: [String(item._id)] })).status, 400);
  assert.equal((await request(`${prefix}`, rootToken, 'POST', { ...body, item: String(inactive._id) })).status, 404);
  assert.equal((await request(`/api/warehouses/${inactiveWarehouse._id}/items`, rootToken, 'POST', body)).status, 404);
  assert.equal((await request(`/api/warehouses/${warehouse._id}/members/${bounded._id}`, rootToken, 'PUT', {})).status, 200);
  assert.equal((await request('/api/auth/me', boundedToken)).status, 401); boundedToken = await login(bounded);
  const stock = { itemType: 'RawMaterial', item: String(item._id), warehouse: String(warehouse._id), quantity: 3, requestId: crypto.randomUUID() };
  assert.equal((await request('/api/inventory/stock-in', boundedToken, 'POST', stock)).status, 404);
  assert.equal(await Assignment.countDocuments(), 0); assert.equal(await Balance.countDocuments(), 0);
  const concurrent = await Promise.all([request(prefix, rootToken, 'POST', body), request(prefix, rootToken, 'POST', body)]);
  assert.deepEqual(concurrent.map((row) => row.status).sort(), [201, 409]); assert.equal(await Assignment.countDocuments(), 1);
  const assignmentList = await request(`${prefix}?limit=1`, rootToken);
  assert.equal(assignmentList.body.totalRecords, 1); assert.equal(assignmentList.body.data[0].itemInfo.materialName, 'Assignment item'); assert.equal(assignmentList.body.data[0].itemInfo.costPrice, undefined);
  assert.equal((await request(identity, rootToken)).status, 200);
  const reviewItem = await RawMaterial.create({ materialCode: 'ASSIGN-REVIEW', materialName: 'Review item', category: category._id, unit: unit._id });
  const reviewBalance = await Balance.create({ warehouse: warehouse._id, item: reviewItem._id, itemType: 'RawMaterial', quantity: 2 });
  const reviewUrl = `${prefix}/reconciliation`;
  assert.equal((await request(reviewUrl)).status, 401); assert.equal((await request(reviewUrl, boundedToken)).status, 403);
  const review = await request(`${reviewUrl}?source=balances&limit=1`, rootToken);
  assert.equal(review.status, 200); assert.equal(review.body.data[0].recordId, String(reviewBalance._id)); assert.deepEqual(review.body.data[0].flags, ['BALANCE_WITHOUT_ASSIGNMENT']); assert.equal(review.body.data[0].canCreateAssignment, true); assert.equal(review.body.data[0].item.costPrice, undefined);
  const assignmentReview = await request(`${reviewUrl}?source=assignments`, rootToken);
  assert.equal(assignmentReview.status, 200); assert.ok(assignmentReview.body.data[0].flags.includes('ACTIVE_ASSIGNMENT_WITHOUT_BALANCE'));
  assert.equal(await Assignment.countDocuments(), 1);
  const itemOptions = await request(`/api/inventory/assignment-options?warehouse=${warehouse._id}&itemType=RawMaterial`, boundedToken);
  assert.equal(itemOptions.status, 200); assert.equal(itemOptions.body.totalRecords, 1); assert.equal(itemOptions.body.data[0].item._id, String(item._id)); assert.equal(itemOptions.body.data[0].item.costPrice, undefined);
  assert.equal((await request(`/api/inventory/assignment-options?warehouse=${foreign._id}&itemType=RawMaterial`, boundedToken)).status, 404);
  assert.equal((await request(`/api/inventory/assignment-options?warehouse=${warehouse._id}&itemType=constructor`, boundedToken)).status, 400);
  assert.equal((await request(`/api/warehouses/${foreign._id}/items/RawMaterial/${item._id}`, rootToken)).status, 404);
  const zeroAlerts = await request('/api/inventory/reorder-alerts?limit=1', boundedToken);
  assert.equal(zeroAlerts.status, 200); assert.equal(zeroAlerts.body.totalRecords, 1); assert.equal(zeroAlerts.body.data[0].quantity, 0);
  const zeroOverview = await request('/api/inventory?limit=1', boundedToken);
  assert.equal(zeroOverview.status, 200); assert.equal(zeroOverview.body.totalRecords, 1); assert.equal(zeroOverview.body.data[0].quantity, 0);
  const zeroDetail = await request(`/api/inventory/warehouse/${warehouse._id}`, boundedToken);
  assert.equal(zeroDetail.status, 200); assert.equal(zeroDetail.body.data[0].quantity, 0);
  const first = await request('/api/inventory/stock-in', boundedToken, 'POST', stock); assert.equal(first.status, 201);
  assert.equal((await request('/api/inventory/stock-in', boundedToken, 'POST', stock)).body.data.replayed, true);
  assert.equal((await request('/api/inventory/stock-in', boundedToken, 'POST', { ...stock, quantity: 4 })).status, 409);
  assert.equal((await Balance.findOne({ warehouse: warehouse._id, item: item._id })).quantity, 3);
  assert.equal(await Transaction.countDocuments(), 1);
  assert.equal((await request(`${identity}/deactivate`, rootToken, 'PATCH', {})).status, 200);
  assert.equal((await request(`${identity}/deactivate`, rootToken, 'PATCH', {})).status, 200);
  assert.equal((await request('/api/inventory/stock-in', boundedToken, 'POST', { ...stock, requestId: crypto.randomUUID() })).status, 404);
  assert.equal((await request('/api/inventory/stock-out', boundedToken, 'POST', { ...stock, requestId: crypto.randomUUID() })).status, 404);
  assert.equal((await request('/api/inventory/audit', boundedToken, 'POST', { itemType: stock.itemType, item: stock.item, warehouse: stock.warehouse, physicalQuantity: 0, reason: 'Count', requestId: crypto.randomUUID() })).status, 404);
  assert.equal((await request(`/api/inventory/assignment-options?warehouse=${warehouse._id}&itemType=RawMaterial`, boundedToken)).body.totalRecords, 0);
  const inactiveReview = await request(`${reviewUrl}?source=balances`, rootToken);
  assert.ok(inactiveReview.body.data.find((row) => String(row.item?._id) === String(item._id)).flags.includes('BALANCE_WITH_INACTIVE_ASSIGNMENT'));
  assert.equal((await request('/api/inventory/reorder-alerts', boundedToken)).body.totalRecords, 0);
  assert.equal((await request('/api/inventory', boundedToken)).body.totalRecords, 0);
  assert.equal((await Balance.findOne({ warehouse: warehouse._id, item: item._id })).quantity, 3);
  assert.equal((await request(`${identity}/reactivate`, rootToken, 'PATCH', {})).status, 200);
  // Pause immediately before the transactional assignment guard, then revoke
  // the assignment in another transaction. The resumed mutation must not
  // create a balance change, ledger entry or idempotency receipt.
  let reached; const arrived = new Promise((resolve) => { reached = resolve; });
  let release; const gate = new Promise((resolve) => { release = resolve; });
  const originalGuard = Assignment.findOneAndUpdate; let waiting = true; let pending;
  const beforeLedger = await Transaction.countDocuments();
  Assignment.findOneAndUpdate = async function (...args) {
    if (waiting && args[2]?.timestamps === false && args[1]?.$inc?.guardVersion) { waiting = false; reached(); await gate; }
    return originalGuard.apply(this, args);
  };
  try {
    pending = request('/api/inventory/stock-in', boundedToken, 'POST', { ...stock, requestId: crypto.randomUUID() });
    await arrived;
    assert.equal((await request(`${identity}/deactivate`, rootToken, 'PATCH', {})).status, 200);
  } finally { release(); }
  try { assert.equal((await pending).status, 404); } finally { Assignment.findOneAndUpdate = originalGuard; }
  assert.equal(await Transaction.countDocuments(), beforeLedger);
  assert.equal((await Balance.findOne({ warehouse: warehouse._id, item: item._id })).quantity, 3);
  assert.equal((await request(`${identity}/reactivate`, rootToken, 'PATCH', {})).status, 200);
  assert.equal((await request('/api/inventory/stock-in', boundedToken, 'POST', { ...stock, requestId: crypto.randomUUID() })).status, 201);
  // A balance in A does not authorize A -> B: both explicit assignments and
  // memberships are required. The receipt and ledgers remain unchanged.
  assert.equal((await request(`/api/warehouses/${foreign._id}/members/${bounded._id}`, rootToken, 'PUT', {})).status, 200);
  boundedToken = await login(bounded);
  const reviewFirstPage = await request(`${reviewUrl}?source=balances&limit=1`, rootToken);
  assert.ok(reviewFirstPage.body.nextCursor);
  const reviewSecondPage = await request(`${reviewUrl}?source=balances&limit=1&cursor=${reviewFirstPage.body.nextCursor}`, rootToken);
  assert.equal(reviewSecondPage.status, 200); assert.notEqual(reviewFirstPage.body.data[0].recordId, reviewSecondPage.body.data[0].recordId);
  assert.equal((await request(prefix, rootToken, 'POST', { itemType: 'RawMaterial', item: String(reviewItem._id), reason: 'Manually verified' })).status, 201);
  const refreshedReview = await request(`${reviewUrl}?source=balances&limit=25`, rootToken);
  const reviewed = refreshedReview.body.data.find((row) => row.recordId === String(reviewBalance._id));
  assert.equal(reviewed.canCreateAssignment, false); assert.equal(reviewed.assignmentStatus, 'Active'); assert.equal((await Balance.findById(reviewBalance._id)).quantity, 2);
  const transferBody = { itemType: 'RawMaterial', item: String(item._id), sourceWarehouse: String(warehouse._id), destinationWarehouse: String(foreign._id), quantity: 1, requestId: crypto.randomUUID() };
  const transfer = (payload = transferBody, token = boundedToken) => request('/api/inventory/transfer', token, 'POST', payload);
  const ledgerBeforeTransfer = await Transaction.countDocuments(), receiptsBeforeTransfer = await Receipt.countDocuments();
  assert.equal((await transfer()).status, 404);
  assert.equal(await Assignment.countDocuments(), 2);
  assert.equal(await Transaction.countDocuments(), ledgerBeforeTransfer); assert.equal(await Receipt.countDocuments(), receiptsBeforeTransfer);
  const foreignPrefix = `/api/warehouses/${foreign._id}/items`, foreignIdentity = `${foreignPrefix}/RawMaterial/${item._id}`;
  assert.equal((await request(foreignPrefix, rootToken, 'POST', body)).status, 201);
  assert.equal((await request(`${identity}/deactivate`, rootToken, 'PATCH', {})).status, 200);
  assert.equal((await transfer()).status, 404);
  assert.equal((await request(`${identity}/reactivate`, rootToken, 'PATCH', {})).status, 200);
  assert.equal((await request(`${foreignIdentity}/deactivate`, rootToken, 'PATCH', {})).status, 200);
  assert.equal((await transfer()).status, 404);
  assert.equal((await request(`${foreignIdentity}/reactivate`, rootToken, 'PATCH', {})).status, 200);
  const missingSource = await RawMaterial.create({ materialCode: 'ASSIGN-M', materialName: 'Missing source', category: category._id, unit: unit._id });
  assert.equal((await request(foreignPrefix, rootToken, 'POST', { itemType: 'RawMaterial', item: String(missingSource._id) })).status, 201);
  assert.equal((await transfer({ ...transferBody, item: String(missingSource._id), requestId: crypto.randomUUID() })).status, 404);
  assert.equal(await Assignment.countDocuments(), 4);
  const duplicateTransfers = await Promise.all([transfer(), transfer()]);
  assert.deepEqual(duplicateTransfers.map((value) => value.status), [201, 201]);
  assert.equal(duplicateTransfers.filter((value) => value.body.data.replayed).length, 1);
  assert.equal((await transfer({ ...transferBody, quantity: 2 })).status, 409);
  assert.equal(await Transaction.countDocuments(), ledgerBeforeTransfer + 2); assert.equal(await Receipt.countDocuments(), receiptsBeforeTransfer + 1);
  assert.equal((await Balance.findOne({ warehouse: warehouse._id, item: item._id })).quantity, 5);
  assert.equal((await Balance.findOne({ warehouse: foreign._id, item: item._id })).quantity, 1);
  let releaseTransfer, reachedTransfer; const transferArrived = new Promise((resolve) => { reachedTransfer = resolve; }); const transferGate = new Promise((resolve) => { releaseTransfer = resolve; });
  let waitTransfer = true; const guardBeforeTransfer = Assignment.findOneAndUpdate;
  Assignment.findOneAndUpdate = async function (...args) { if (waitTransfer && args[2]?.timestamps === false && args[1]?.$inc?.guardVersion) { waitTransfer = false; reachedTransfer(); await transferGate; } return guardBeforeTransfer.apply(this, args); };
  let pendingTransfer;
  try { pendingTransfer = transfer({ ...transferBody, requestId: crypto.randomUUID() }); await transferArrived; assert.equal((await request(`${identity}/deactivate`, rootToken, 'PATCH', {})).status, 200); }
  finally { releaseTransfer(); }
  try { assert.equal((await pendingTransfer).status, 404); } finally { Assignment.findOneAndUpdate = guardBeforeTransfer; }
  assert.equal(await Transaction.countDocuments(), ledgerBeforeTransfer + 2); assert.equal(await Receipt.countDocuments(), receiptsBeforeTransfer + 1);
  assert.equal((await Balance.findOne({ warehouse: warehouse._id, item: item._id })).quantity, 5);
  assert.equal((await request(`${identity}/reactivate`, rootToken, 'PATCH', {})).status, 200);
  // Revocation while a transaction waits on the actor guard must invalidate
  // the in-flight session without moving stock.
  let reachedActor, releaseActor; const actorArrived = new Promise((resolve) => { reachedActor = resolve; }); const actorGate = new Promise((resolve) => { releaseActor = resolve; });
  const oldActorGuard = User.findOneAndUpdate; let waitActor = true;
  User.findOneAndUpdate = async function (...args) { if (waitActor && args[0]?.role === 'inventory_store_manager' && args[1]?.$inc?.assignmentGuardVersion) { waitActor = false; reachedActor(); await actorGate; } return oldActorGuard.apply(this, args); };
  try { pendingTransfer = transfer({ ...transferBody, requestId: crypto.randomUUID() }); await actorArrived; assert.equal((await request(`/api/warehouses/${foreign._id}/members/${bounded._id}`, rootToken, 'DELETE')).status, 200); }
  finally { releaseActor(); }
  try { assert.equal((await pendingTransfer).status, 401); } finally { User.findOneAndUpdate = oldActorGuard; }
  assert.equal(await Transaction.countDocuments(), ledgerBeforeTransfer + 2); assert.equal(await Receipt.countDocuments(), receiptsBeforeTransfer + 1);
  assert.equal((await request(`/api/warehouses/${foreign._id}/members/${bounded._id}`, rootToken, 'PUT', {})).status, 200);
  boundedToken = await login(bounded);
  const adminToken = await login(adminUser);
  assert.equal((await request(prefix, adminToken)).status, 200);
  assert.equal((await request('/api/auth/permissions/config/update', rootToken, 'POST', { expectedVersion: 0, roleKey: 'admin', changes: [{ moduleKey: 'products', actionKey: 'assign', value: false }] })).status, 200);
  assert.equal((await request(`${identity}/deactivate`, adminToken, 'PATCH', {})).status, 401);
  const restrictedAdmin = await login(adminUser);
  assert.equal((await request(`${identity}/deactivate`, restrictedAdmin, 'PATCH', {})).status, 403);
  assert.equal((await Assignment.findById(`${warehouse._id}:RawMaterial:${item._id}`)).status, 'Active');
  // Brand is the one reference type whose application writers have been
  // coordinated with deletion: unreferenced deletion can safely succeed.
  const freeBrand = await Brand.create({ name: 'Unreferenced test brand' });
  assert.equal((await request(`/api/product-settings/brands/${freeBrand._id}`, rootToken, 'DELETE')).status, 200);
  assert.equal(await Brand.exists({ _id: freeBrand._id }), null);
  const usedBrand = await Brand.create({ name: 'Referenced test brand' });
  const productBody = { productCode: 'BRAND-REF', productName: 'Brand product', productType: 'Finished Product', category: String(category._id), unit: String(unit._id), brand: String(usedBrand._id) };
  assert.equal((await request('/api/products', rootToken, 'POST', productBody)).status, 201);
  const unbranded = await request('/api/products', rootToken, 'POST', { ...productBody, productCode: 'BRAND-UPDATE', brand: null });
  assert.equal(unbranded.status, 201);
  assert.equal((await request(`/api/products/${unbranded.body.data._id}`, rootToken, 'PUT', { ...productBody, productCode: 'BRAND-UPDATE' })).status, 200);
  const brandConflict = await request(`/api/product-settings/brands/${usedBrand._id}`, rootToken, 'DELETE'); assert.equal(brandConflict.status, 409); assert.equal(brandConflict.body.code, 'ENTITY_REFERENCED');
  const legacyBrand = await Brand.create({ name: 'Legacy string brand' });
  await Product.collection.insertOne({ _id: new mongoose.Types.ObjectId(), productCode: 'LEGACY-BRAND', brand: String(legacyBrand._id).toUpperCase() });
  assert.equal((await request(`/api/product-settings/brands/${legacyBrand._id}`, rootToken, 'DELETE')).status, 409);
  const inactiveBrand = await Brand.create({ name: 'Inactive test brand', status: 'Inactive' });
  assert.equal((await request('/api/products', rootToken, 'POST', { ...productBody, productCode: 'BRAND-INACTIVE', brand: String(inactiveBrand._id) })).status, 404);
  const raceBrand = await Brand.create({ name: 'Race test brand' });
  let reachedBrand, releaseBrand; const brandArrived = new Promise((resolve) => { reachedBrand = resolve; }); const brandGate = new Promise((resolve) => { releaseBrand = resolve; });
  const oldBrandGuard = Brand.findOneAndUpdate; let waitBrand = true; let pendingProduct;
  Brand.findOneAndUpdate = async function (...args) { if (waitBrand && String(args[0]?._id) === String(raceBrand._id) && args[0]?.status === 'Active') { waitBrand = false; reachedBrand(); await brandGate; } return oldBrandGuard.apply(this, args); };
  try { pendingProduct = request('/api/products', rootToken, 'POST', { ...productBody, productCode: 'BRAND-RACE', brand: String(raceBrand._id) }); await brandArrived; assert.equal((await request(`/api/product-settings/brands/${raceBrand._id}`, restrictedAdmin, 'DELETE')).status, 200); }
  finally { releaseBrand(); }
  try { assert.equal((await pendingProduct).status, 404); } finally { Brand.findOneAndUpdate = oldBrandGuard; }
  assert.equal(await Product.exists({ productCode: 'BRAND-RACE' }), null);
  const deactivateRaceBrand = await Brand.create({ name: 'Deactivation race brand' });
  let reachedDeactivate, releaseDeactivate; const deactivateArrived = new Promise((resolve) => { reachedDeactivate = resolve; }); const deactivateGate = new Promise((resolve) => { releaseDeactivate = resolve; });
  let waitDeactivate = true;
  Brand.findOneAndUpdate = async function (...args) { if (waitDeactivate && String(args[0]?._id) === String(deactivateRaceBrand._id) && args[0]?.status === 'Active') { waitDeactivate = false; reachedDeactivate(); await deactivateGate; } return oldBrandGuard.apply(this, args); };
  try { pendingProduct = request('/api/products', rootToken, 'POST', { ...productBody, productCode: 'BRAND-DEACTIVATE-RACE', brand: String(deactivateRaceBrand._id) }); await deactivateArrived; assert.equal((await request(`/api/product-settings/brands/${deactivateRaceBrand._id}`, restrictedAdmin, 'PUT', { name: 'Deactivation race brand', status: 'Inactive' })).status, 200); }
  finally { releaseDeactivate(); }
  try { assert.equal((await pendingProduct).status, 404); } finally { Brand.findOneAndUpdate = oldBrandGuard; }
  assert.equal(await Product.exists({ productCode: 'BRAND-DEACTIVATE-RACE' }), null);
  assert.equal((await request('/api/auth/permissions/config/update', rootToken, 'POST', { expectedVersion: 1, roleKey: 'inventory_store_manager', changes: [{ moduleKey: 'stock_transfer', actionKey: 'create', value: false }] })).status, 200);
  assert.equal((await transfer()).status, 401);
  boundedToken = await login(bounded);
  assert.equal((await transfer()).status, 403);
  assert.equal(await Transaction.countDocuments(), ledgerBeforeTransfer + 2); assert.equal(await Receipt.countDocuments(), receiptsBeforeTransfer + 1);
  // Creation cannot commit after a source item becomes inactive.
  const raceItem = await RawMaterial.create({ materialCode: 'ASSIGN-RACE-I', materialName: 'Race item', category: category._id, unit: unit._id });
  let reachedItem, releaseItem; const itemArrived = new Promise((resolve) => { reachedItem = resolve; }); const itemGate = new Promise((resolve) => { releaseItem = resolve; });
  const oldItemGuard = RawMaterial.findOneAndUpdate; let waitItem = true;
  RawMaterial.findOneAndUpdate = async function (...args) { if (waitItem && String(args[0]?._id) === String(raceItem._id) && args[0]?.status === 'Active') { waitItem = false; reachedItem(); await itemGate; } return oldItemGuard.apply(this, args); };
  let pendingAssignment;
  try { pendingAssignment = request(prefix, rootToken, 'POST', { itemType: 'RawMaterial', item: String(raceItem._id) }); await itemArrived; assert.equal((await request(`/api/raw-materials/${raceItem._id}`, rootToken, 'DELETE')).status, 200); }
  finally { releaseItem(); }
  try { assert.equal((await pendingAssignment).status, 404); } finally { RawMaterial.findOneAndUpdate = oldItemGuard; }
  assert.equal(await Assignment.countDocuments({ item: raceItem._id }), 0);
  // The same property holds if the destination warehouse is deactivated.
  const warehouseRaceItem = await RawMaterial.create({ materialCode: 'ASSIGN-RACE-W', materialName: 'Warehouse race item', category: category._id, unit: unit._id });
  let reachedWarehouse, releaseWarehouse; const warehouseArrived = new Promise((resolve) => { reachedWarehouse = resolve; }); const warehouseGate = new Promise((resolve) => { releaseWarehouse = resolve; });
  const oldWarehouseGuard = Warehouse.findOneAndUpdate; let waitWarehouse = true;
  Warehouse.findOneAndUpdate = async function (...args) { if (waitWarehouse && String(args[0]?._id) === String(foreign._id) && args[0]?.status === 'Active') { waitWarehouse = false; reachedWarehouse(); await warehouseGate; } return oldWarehouseGuard.apply(this, args); };
  try { pendingAssignment = request(foreignPrefix, rootToken, 'POST', { itemType: 'RawMaterial', item: String(warehouseRaceItem._id) }); await warehouseArrived; assert.equal((await request(`/api/warehouses/${foreign._id}`, rootToken, 'PUT', { warehouseCode: 'ASSIGN-B', warehouseName: 'Assignment B', location: 'fixture', status: 'Inactive' })).status, 200); }
  finally { releaseWarehouse(); }
  try { assert.equal((await pendingAssignment).status, 404); } finally { Warehouse.findOneAndUpdate = oldWarehouseGuard; }
  assert.equal(await Assignment.countDocuments({ item: warehouseRaceItem._id }), 0);
  assert.equal((await transfer({ ...transferBody, requestId: crypto.randomUUID() }, rootToken)).status, 404);
  assert.equal((await request(`/api/warehouses/${foreign._id}`, rootToken, 'PUT', { warehouseCode: 'ASSIGN-B', warehouseName: 'Assignment B', location: 'fixture', status: 'Active' })).status, 200);
  assert.equal((await request(`/api/warehouses/${warehouse._id}`, rootToken, 'PUT', { warehouseCode: 'ASSIGN-A', warehouseName: 'Assignment A', location: 'fixture', status: 'Inactive' })).status, 200);
  assert.equal((await transfer({ ...transferBody, requestId: crypto.randomUUID() }, rootToken)).status, 404);
  assert.equal((await request(`/api/warehouses/${warehouse._id}`, rootToken, 'PUT', { warehouseCode: 'ASSIGN-A', warehouseName: 'Assignment A', location: 'fixture', status: 'Active' })).status, 200);
  assert.equal(await Transaction.countDocuments(), ledgerBeforeTransfer + 2); assert.equal(await Receipt.countDocuments(), receiptsBeforeTransfer + 1);
  const vendor = await Vendor.create({ vendorCode: 'ASSIGN-V', vendorName: 'Historical vendor', email: 'vendor@example.test' });
  const unusedVendor = await Vendor.create({ vendorCode: 'ASSIGN-U', vendorName: 'Unused vendor', email: 'unused@example.test' });
  const po = await PurchaseOrder.create({ poNumber: 'ASSIGN-HIST', vendorId: vendor._id, warehouseId: warehouse._id, items: [{ itemType: 'RawMaterial', item: item._id, quantity: 1 }], status: 'CANCELLED', createdBy: root._id });
  for (const url of [`/api/vendors/${vendor._id}`, `/api/warehouses/${warehouse._id}`, `/api/product-settings/categories/${category._id}`, `/api/product-settings/units/${unit._id}`]) {
    const result = await request(url, rootToken, 'DELETE'); assert.equal(result.status, 409, url); assert.equal(result.body.code, 'ENTITY_REFERENCED');
  }
  const unavailable = await request(`/api/vendors/${unusedVendor._id}`, rootToken, 'DELETE'); assert.equal(unavailable.status, 503); assert.equal(unavailable.body.code, 'REFERENCE_INTEGRITY_UNAVAILABLE');
  // Minimal synthetic records exercise hard-delete protection, not the
  // creation workflow or schema validation of these finance documents.
  const grnId = new mongoose.Types.ObjectId(), freeGrn = new mongoose.Types.ObjectId();
  const billId = new mongoose.Types.ObjectId(), freeBill = new mongoose.Types.ObjectId();
  const invoiceId = new mongoose.Types.ObjectId(), freeInvoice = new mongoose.Types.ObjectId();
  await GRN.collection.insertMany([{ _id: grnId, status: 'Draft' }, { _id: freeGrn, status: 'Draft' }]);
  await PurchaseBill.collection.insertMany([{ _id: billId, status: 'DRAFT', grnsConsidered: [grnId] }, { _id: freeBill, status: 'DRAFT' }]);
  await AccountsPayable.collection.insertOne({ _id: new mongoose.Types.ObjectId(), purchaseBill: billId });
  await Invoice.collection.insertMany([{ _id: invoiceId, invoiceNumber: 'ASSIGN-REF', paymentStatus: 'Unpaid', amountPaid: 0 }, { _id: freeInvoice, invoiceNumber: 'ASSIGN-FREE', paymentStatus: 'Unpaid', amountPaid: 0 }]);
  await Subscription.collection.insertOne({ _id: new mongoose.Types.ObjectId(), invoice: invoiceId });
  for (const [url, expected] of [[`/api/grns/${grnId}`, 409], [`/api/grns/${freeGrn}`, 503], [`/api/purchase-bills/${billId}`, 409], [`/api/purchase-bills/${freeBill}`, 503], [`/api/invoices/${invoiceId}`, 409], [`/api/invoices/${freeInvoice}`, 503]]) {
    const result = await request(url, rootToken, 'DELETE'); assert.equal(result.status, expected, url); assert.equal(result.body.code, expected === 409 ? 'ENTITY_REFERENCED' : 'REFERENCE_INTEGRITY_UNAVAILABLE');
  }
  assert.equal((await request(`/api/grns/${grnId}`, boundedToken, 'DELETE')).status, 403);
  assert.ok(await GRN.exists({ _id: grnId })); assert.ok(await GRN.exists({ _id: freeGrn })); assert.ok(await PurchaseBill.exists({ _id: billId })); assert.ok(await PurchaseBill.exists({ _id: freeBill })); assert.ok(await Invoice.exists({ _id: invoiceId })); assert.ok(await Invoice.exists({ _id: freeInvoice }));
  assert.ok(await Vendor.exists({ _id: vendor._id })); assert.ok(await Vendor.exists({ _id: unusedVendor._id })); assert.ok(await Warehouse.exists({ _id: warehouse._id })); assert.ok(await PurchaseOrder.exists({ _id: po._id }));
  const deactivatedItem = await request(`/api/raw-materials/${item._id}`, rootToken, 'DELETE'); assert.equal(deactivatedItem.status, 200); assert.equal(deactivatedItem.body.data.status, 'Inactive');
  assert.ok(await PurchaseOrder.exists({ _id: po._id })); assert.equal((await Balance.findOne({ warehouse: warehouse._id, item: item._id })).quantity, 5);
  // Simulate malformed legacy history only after all writes have finished;
  // index removal is restricted to this verified disposable database.
  const uniqueIndex = (await Balance.collection.indexes()).find((index) => index.unique && index.key.itemType === 1 && index.key.item === 1 && index.key.warehouse === 1);
  assert.ok(uniqueIndex); await Balance.collection.dropIndex(uniqueIndex.name);
  const malformedId = new mongoose.Types.ObjectId(), missingId = new mongoose.Types.ObjectId();
  await Balance.collection.insertMany([
    { _id: new mongoose.Types.ObjectId(), warehouse: warehouse._id, itemType: 'RawMaterial', item: reviewItem._id, quantity: 9 },
    { _id: malformedId, warehouse: warehouse._id, itemType: 'RawMaterial', item: [reviewItem._id], quantity: 2 },
    { _id: missingId, warehouse: warehouse._id, itemType: 'RawMaterial', item: new mongoose.Types.ObjectId(), quantity: 2 },
    { _id: new mongoose.Types.ObjectId(), warehouse: inactiveWarehouse._id, itemType: 'RawMaterial', item: reviewItem._id, quantity: 1 },
  ]);
  const anomalies = await request(`${reviewUrl}?source=balances&limit=25`, rootToken);
  assert.ok(anomalies.body.data.find((row) => row.recordId === String(reviewBalance._id)).flags.includes('AMBIGUOUS_BALANCES'));
  assert.ok(anomalies.body.data.find((row) => row.recordId === String(malformedId)).flags.includes('MALFORMED_RELATIONSHIP'));
  assert.ok(anomalies.body.data.find((row) => row.recordId === String(missingId)).flags.includes('ITEM_MISSING'));
  assert.ok(anomalies.body.data.find((row) => String(row.item?._id) === String(item._id)).flags.includes('ITEM_INACTIVE'));
  const inactiveWarehouseReview = await request(`/api/warehouses/${inactiveWarehouse._id}/items/reconciliation?source=balances`, rootToken);
  assert.ok(inactiveWarehouseReview.body.data[0].flags.includes('WAREHOUSE_INACTIVE')); assert.equal(inactiveWarehouseReview.body.data[0].canCreateAssignment, false);
  const ambiguousItem = await RawMaterial.create({ materialCode: 'ASSIGN-LEGACY', materialName: 'Ambiguous legacy assignment', category: category._id, unit: unit._id });
  const ambiguousBalance = await Balance.create({ warehouse: warehouse._id, itemType: 'RawMaterial', item: ambiguousItem._id, quantity: 1 });
  await Assignment.collection.insertOne({ _id: 'legacy-noncanonical', warehouse: String(warehouse._id), itemType: 'RawMaterial', item: String(ambiguousItem._id), status: 'Active' });
  const ambiguousReview = await request(`${reviewUrl}?source=balances&limit=25`, rootToken);
  const ambiguous = ambiguousReview.body.data.find((row) => row.recordId === String(ambiguousBalance._id));
  assert.ok(ambiguous.flags.includes('AMBIGUOUS_ASSIGNMENTS')); assert.equal(ambiguous.canCreateAssignment, false);
  assert.equal((await request(prefix, rootToken, 'POST', { itemType: 'RawMaterial', item: String(ambiguousItem._id) })).status, 409);
});
