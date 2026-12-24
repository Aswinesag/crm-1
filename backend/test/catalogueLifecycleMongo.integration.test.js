// This suite writes only to the exact empty disposable target verified below.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const mongoose = require('mongoose');
const express = require('express');
const User = require('../models/User');
const Role = require('../models/Role');
const Registry = require('../models/PermissionRegistry');
const Category = require('../models/Category');
const SubCategory = require('../models/SubCategory');
const Unit = require('../models/Unit');
const Product = require('../models/Product');
const PurchaseRequisition = require('../models/PurchaseRequisition');
const RFQ = require('../models/RFQ');
const Vendor = require('../models/Vendor');
const { buildRegistryFromWorkbook } = require('../services/rbacRegistryService');
const URI = 'mongodb://127.0.0.1:39284/codex-rbac14-lifecycle-test?replicaSet=codexRbac14Lifecycle';
const DIR = path.resolve(__dirname, '../../.tmp-rbac14-lifecycle-39284').toLowerCase();

test('catalogue reference creation and update serialize against lifecycle changes', async (t) => {
  const pid = Number(process.env.RBAC14_LIFECYCLE_PID);
  if (process.env.RBAC14_LIFECYCLE_URI !== URI || !Number.isSafeInteger(pid) || pid <= 0) throw Error('Refusing non-disposable target');
  await mongoose.connect(URI, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 8000 });
  let verified = false; let server; const oldSecret = process.env.JWT_SECRET; process.env.JWT_SECRET = 'synthetic-catalogue-test';
  t.after(async () => { try { if (server) await new Promise((resolve) => server.close(resolve)); if (verified && mongoose.connection.name === 'codex-rbac14-lifecycle-test') await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); if (oldSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = oldSecret; } });
  const admin = mongoose.connection.db.admin(), status = await admin.serverStatus(), options = (await admin.command({ getCmdLineOpts: 1 })).parsed, hello = await admin.command({ hello: 1 });
  if (status.pid !== pid || options.net?.port !== 39284 || options.replication?.replSet !== 'codexRbac14Lifecycle' || path.resolve(options.storage?.dbPath || '').toLowerCase() !== DIR || hello.setName !== 'codexRbac14Lifecycle' || !hello.isWritablePrimary || mongoose.connection.name !== 'codex-rbac14-lifecycle-test') throw Error('Unsafe replica identity');
  assert.equal((await mongoose.connection.db.listCollections({}, { nameOnly: true }).toArray()).length, 0); verified = true;
  const registry = { ...buildRegistryFromWorkbook(), active: true }; await Registry.create(registry);
  await Role.insertMany(registry.roles.map((role) => ({ ...role, active: true, registryVersion: registry.version, sourceChecksum: registry.source.checksum })));
  const [root, other] = await User.create([{ name: 'Synthetic root', email: 'root@example.test', password: 'FixturePassword123', phoneNum: '000', role: 'super_admin' }, { name: 'Synthetic admin', email: 'admin@example.test', password: 'FixturePassword123', phoneNum: '000', role: 'admin' }]);
  const app = express(); app.use(express.json()); app.use('/api/auth', require('../routes/auth')); app.use('/api/product-settings', require('../routes/productSettingRoutes')); app.use('/api/purchase-requisitions', require('../routes/purchaseRequisitionRoutes')); app.use('/api/vendors', require('../routes/vendor/vendorRoutes')); app.use('/api', require('../routes/productMasterRoutes'));
  server = await new Promise((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); }); const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (url, token, method = 'GET', body) => { const response = await fetch(base + url, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: response.status, body: await response.json() }; };
  const login = async (user) => { const response = await request('/api/auth/login', null, 'POST', { email: user.email, password: 'FixturePassword123' }); assert.equal(response.status, 200); return response.body.token; };
  const rootToken = await login(root), adminToken = await login(other);
  const category = await Category.create({ name: 'Catalogue category' }), unit = await Unit.create({ name: 'Catalogue unit' });
  const productBody = { productCode: 'CAT-BASE', productName: 'Catalogue item', productType: 'Finished Product', category: String(category._id), unit: String(unit._id) };
  assert.equal((await request('/api/products', null, 'POST', productBody)).status, 401);
  const created = await request('/api/products', rootToken, 'POST', productBody); assert.equal(created.status, 201); const productId = created.body.data._id;
  const otherCategory = await Category.create({ name: 'Other category' });
  const sub = await request('/api/product-settings/subcategories', rootToken, 'POST', { name: 'Fixture subcategory', category: String(category._id), status: 'Active' }); assert.equal(sub.status, 201);
  const subId = sub.body.data._id;
  const wrongParent = await request('/api/product-settings/subcategories/' + subId, rootToken, 'PUT', { name: 'Fixture subcategory', category: String(otherCategory._id), status: 'Active' }); assert.equal(wrongParent.status, 409); assert.equal(wrongParent.body.code, 'SUBCATEGORY_PARENT_CHANGE_BLOCKED');
  assert.equal((await SubCategory.findById(subId)).category.toString(), String(category._id));
  assert.equal((await request('/api/products', rootToken, 'POST', { ...productBody, productCode: 'CAT-WRONG', category: String(otherCategory._id), subCategory: subId })).status, 400);

  // Pause a writer immediately before its source guard; the other synthetic
  // account commits deactivation before the writer is allowed to continue.
  const race = async ({ Model, source, write, deactivate }) => {
    let signal, release; const reached = new Promise((resolve) => { signal = resolve; }), gate = new Promise((resolve) => { release = resolve; });
    const original = Model.findOneAndUpdate; let waiting = true; let pending;
    Model.findOneAndUpdate = async function (...args) { if (waiting && String(args[0]?._id) === String(source) && ['Active', 'ACTIVE'].includes(args[0]?.status) && args[1]?.$inc?.__v) { waiting = false; signal(); await gate; } return original.apply(this, args); };
    try { pending = write(); await reached; assert.equal((await deactivate()).status, 200); }
    finally { release(); }
    try { return await pending; } finally { Model.findOneAndUpdate = original; }
  };
  const catRace = await Category.create({ name: 'Category race' });
  const productRace = await race({ Model: Category, source: catRace._id, write: () => request('/api/products', rootToken, 'POST', { ...productBody, productCode: 'CAT-RACE', category: String(catRace._id) }), deactivate: () => request('/api/product-settings/categories/' + catRace._id, adminToken, 'PUT', { name: 'Category race', status: 'Inactive' }) });
  assert.equal(productRace.status, 404); assert.equal(await Product.exists({ productCode: 'CAT-RACE' }), null);
  const catSubRace = await Category.create({ name: 'Subcategory race' });
  const subRace = await race({ Model: Category, source: catSubRace._id, write: () => request('/api/product-settings/subcategories', rootToken, 'POST', { name: 'Must not persist', category: String(catSubRace._id) }), deactivate: () => request('/api/product-settings/categories/' + catSubRace._id, adminToken, 'PUT', { name: 'Subcategory race', status: 'Inactive' }) });
  assert.equal(subRace.status, 404); assert.equal(await SubCategory.exists({ name: 'Must not persist' }), null);
  const unitRace = await Unit.create({ name: 'Unit race' });
  const updateRace = await race({ Model: Unit, source: unitRace._id, write: () => request('/api/products/' + productId, rootToken, 'PUT', { ...productBody, unit: String(unitRace._id), productName: 'Must not persist' }), deactivate: () => request('/api/product-settings/units/' + unitRace._id, adminToken, 'PUT', { name: 'Unit race', status: 'Inactive' }) });
  assert.equal(updateRace.status, 404); const originalProduct = await Product.findById(productId); assert.equal(originalProduct.productName, 'Catalogue item'); assert.equal(String(originalProduct.unit), String(unit._id));
  const subForRace = await SubCategory.create({ name: 'Subcategory item race', category: category._id });
  const subItemRace = await race({ Model: Category, source: category._id, write: () => request('/api/products', rootToken, 'POST', { ...productBody, productCode: 'SUB-RACE', subCategory: String(subForRace._id) }), deactivate: () => request('/api/product-settings/subcategories/' + subForRace._id, adminToken, 'PUT', { name: 'Subcategory item race', category: String(category._id), status: 'Inactive' }) });
  assert.equal(subItemRace.status, 404); assert.equal(await Product.exists({ productCode: 'SUB-RACE' }), null);
  // Reverse ordering: the dependent write commits while deactivation is
  // paused; afterwards it remains a historical reference, not a dangling one.
  const committedFirst = await Category.create({ name: 'Committed first' });
  let atDeactivate, releaseDeactivate; const deactivateReached = new Promise((resolve) => { atDeactivate = resolve; }), deactivateGate = new Promise((resolve) => { releaseDeactivate = resolve; });
  const originalCategoryUpdate = Category.findByIdAndUpdate; let waitingDeactivate = true; let pendingDeactivate;
  Category.findByIdAndUpdate = function (...args) { if (waitingDeactivate && String(args[0]) === String(committedFirst._id)) { waitingDeactivate = false; return (async () => { atDeactivate(); await deactivateGate; return originalCategoryUpdate.apply(this, args); })(); } return originalCategoryUpdate.apply(this, args); };
  try { pendingDeactivate = request('/api/product-settings/categories/' + committedFirst._id, adminToken, 'PUT', { name: 'Committed first', status: 'Inactive' }); await deactivateReached; assert.equal((await request('/api/products', rootToken, 'POST', { ...productBody, productCode: 'FIRST-COMMITTED', category: String(committedFirst._id) })).status, 201); }
  finally { releaseDeactivate(); }
  try { assert.equal((await pendingDeactivate).status, 200); } finally { Category.findByIdAndUpdate = originalCategoryUpdate; }
  assert.ok(await Product.exists({ productCode: 'FIRST-COMMITTED', category: committedFirst._id })); assert.equal((await Category.findById(committedFirst._id)).status, 'Inactive');
  const competing = await Promise.all([
    request('/api/products', rootToken, 'POST', { ...productBody, productCode: 'CAT-COMPETE-1' }),
    request('/api/products', adminToken, 'POST', { ...productBody, productCode: 'CAT-COMPETE-2' }),
  ]);
  assert.deepEqual(competing.map((entry) => entry.status), [201, 201]);
  // A previously committed reference remains readable after deactivation.
  assert.equal((await request('/api/product-settings/categories/' + category._id, adminToken, 'PUT', { name: 'Catalogue category', status: 'Inactive' })).status, 200);
  const historical = await request('/api/products/' + productId, rootToken); assert.equal(historical.status, 200); assert.equal(historical.body.data.category.status, 'Inactive');
  const blockedDelete = await request('/api/product-settings/categories/' + category._id, rootToken, 'DELETE'); assert.equal(blockedDelete.status, 409); assert.equal(blockedDelete.body.code, 'ENTITY_REFERENCED');
  assert.equal((await request('/api/products', rootToken, 'POST', { ...productBody, productCode: 'INACTIVE-CAT' })).status, 404);
  assert.equal((await request('/api/product-settings/subcategories', rootToken, 'POST', { name: 'New inactive child', category: String(category._id), status: 'Inactive' })).status, 404);
  assert.equal((await request('/api/product-settings/subcategories/' + subId, rootToken, 'PUT', { name: 'Fixture subcategory', category: String(category._id), status: 'Inactive' })).status, 200);
  assert.equal((await request('/api/products/' + productId, rootToken, 'DELETE')).status, 200);
  assert.equal((await request('/api/products/' + productId + '/status', rootToken, 'PATCH', { status: 'Active' })).status, 404);
  assert.equal((await Product.findById(productId)).status, 'Inactive');
  assert.equal((await request('/api/product-settings/categories/' + category._id, adminToken, 'PUT', { name: 'Catalogue category', status: 'Active' })).status, 200);
  assert.equal((await request('/api/products/' + productId + '/status', rootToken, 'PATCH', { status: 'Active' })).status, 200);
  const prBody = { requisitionNo: 'SYNTHETIC-PR-1', department: 'Fixture', status: 'DRAFT', items: [{ itemType: 'Product', item: productId, requestedQuantity: 1 }] };
  const pr = await request('/api/purchase-requisitions', rootToken, 'POST', prBody); assert.equal(pr.status, 201); assert.equal(String(pr.body.data.items[0].item), productId);
  assert.equal((await request('/api/purchase-requisitions/' + pr.body.data._id + '/status', rootToken, 'PUT', { status: 'PENDING' })).status, 200);
  assert.equal((await request('/api/purchase-requisitions/' + pr.body.data._id + '/status', adminToken, 'PUT', { status: 'APPROVED' })).status, 200);
  const vendor = await Vendor.create({ vendorCode: 'CAT-VENDOR', vendorName: 'Synthetic vendor' });
  const prVendor = await request('/api/purchase-requisitions', rootToken, 'POST', { ...prBody, requisitionNo: 'SYNTHETIC-PR-VENDOR' }); assert.equal(prVendor.status, 201);
  assert.equal((await request('/api/purchase-requisitions/' + prVendor.body.data._id + '/status', rootToken, 'PUT', { status: 'PENDING' })).status, 200);
  assert.equal((await request('/api/purchase-requisitions/' + prVendor.body.data._id + '/status', adminToken, 'PUT', { status: 'APPROVED' })).status, 200);
  const vendorRace = await Vendor.create({ vendorCode: 'CAT-VENDOR-RACE', vendorName: 'Vendor race' });
  const blockedVendor = await race({ Model: Vendor, source: vendorRace._id, write: () => request('/api/purchase-requisitions/' + prVendor.body.data._id + '/rfq', rootToken, 'POST', { vendorIds: [String(vendorRace._id)] }), deactivate: () => request('/api/vendors/' + vendorRace._id, adminToken, 'PUT', { status: 'INACTIVE' }) });
  assert.equal(blockedVendor.status, 400); assert.equal(await RFQ.countDocuments({ sourceRequisition: prVendor.body.data._id }), 0); assert.equal((await PurchaseRequisition.findById(prVendor.body.data._id)).status, 'APPROVED');
  assert.equal((await request('/api/purchase-requisitions', rootToken, 'POST', { ...prBody, requisitionNo: 'SYNTHETIC-PR-DUP', items: [...prBody.items, { ...prBody.items[0], item: productId.toUpperCase() }] })).status, 400);
  const rfqRace = await race({ Model: Product, source: productId, write: () => request('/api/purchase-requisitions/' + pr.body.data._id + '/rfq', rootToken, 'POST', { vendorIds: [String(vendor._id)] }), deactivate: () => request('/api/products/' + productId, adminToken, 'DELETE') });
  assert.equal(rfqRace.status, 404); assert.equal(await RFQ.countDocuments({ sourceRequisition: pr.body.data._id }), 0); assert.equal((await PurchaseRequisition.findById(pr.body.data._id)).status, 'APPROVED');
  assert.equal((await request('/api/products/' + productId + '/status', rootToken, 'PATCH', { status: 'Active' })).status, 200);
  assert.equal((await request('/api/purchase-requisitions/' + pr.body.data._id + '/rfq', rootToken, 'POST', { vendorIds: [String(vendor._id)] })).status, 201);
  assert.equal(await RFQ.countDocuments({ sourceRequisition: pr.body.data._id }), 1);
  const prRace = await race({ Model: Product, source: productId, write: () => request('/api/purchase-requisitions', rootToken, 'POST', { ...prBody, requisitionNo: 'SYNTHETIC-PR-RACE' }), deactivate: () => request('/api/products/' + productId, adminToken, 'DELETE') });
  assert.equal(prRace.status, 404); assert.equal(await PurchaseRequisition.exists({ requisitionNo: 'SYNTHETIC-PR-RACE' }), null);
  assert.ok(await PurchaseRequisition.exists({ _id: pr.body.data._id })); assert.equal((await Product.findById(productId)).status, 'Inactive');
  const unused = await Category.create({ name: 'Unused category' });
  const unavailable = await request('/api/product-settings/categories/' + unused._id, rootToken, 'DELETE'); assert.equal(unavailable.status, 503); assert.equal(unavailable.body.code, 'REFERENCE_INTEGRITY_UNAVAILABLE');
  const override = await request('/api/auth/permissions/config/update', rootToken, 'POST', { expectedVersion: 0, roleKey: 'admin', changes: [{ moduleKey: 'product_categories', actionKey: 'view', value: false }] }); assert.equal(override.status, 200);
  assert.equal((await request('/api/product-settings/categories', adminToken, 'POST', { name: 'Denied stale', status: 'Active' })).status, 401);
  const restrictedAdmin = await login(other);
  assert.equal((await request('/api/product-settings/categories', restrictedAdmin, 'POST', { name: 'Denied missing view', status: 'Active' })).status, 403);
  assert.equal(await Category.exists({ name: 'Denied missing view' }), null);
});
