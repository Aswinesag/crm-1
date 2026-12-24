// Isolated unit and loopback HTTP tests: all database model calls are stubbed.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const Role = require('../models/Role');
const PermissionRegistry = require('../models/PermissionRegistry');
const Ticket = require('../models/Ticket');
const Product = require('../models/Product');
const Category = require('../models/Category');
const Unit = require('../models/Unit');
const SubCategory = require('../models/SubCategory');
const Warehouse = require('../models/Warehouse');
const Vendor = require('../models/Vendor');
const InventoryBalance = require('../models/InventoryBalance');
const WarehouseMembership = require('../models/WarehouseMembership');
const RawMaterial = require('../models/RawMaterial');
const Component = require('../models/Component');
const PurchaseOrder = require('../models/PurchaseOrder');
const PurchaseRequisition = require('../models/PurchaseRequisition');
const GRN = require('../models/grn/grnModel');
const RFQ = require('../models/RFQ');
const { buildRegistryFromWorkbook } = require('../services/rbacRegistryService');
const { issueSessionToken } = require('../utils/authSession');
const { validateIdentity } = require('../services/canonicalInventoryService');
const tickets = require('../controllers/ticketController');
const products = require('../controllers/productMasterController');
const productRoutes = require('../routes/productMasterRoutes');
const settingsRoutes = require('../routes/productSettingRoutes');
const warehouseRoutes = require('../routes/warehouseRoutes');
const vendorRoutes = require('../routes/vendor/vendorRoutes');
const inventoryRoutes = require('../routes/inventoryRoutes');
const poRoutes = require('../routes/purchaseOrderRoutes');
const prRoutes = require('../routes/purchaseRequisitionRoutes');
const grnRoutes = require('../routes/grnRoutes');
const rfqRoutes = require('../routes/rfqRoutes');

const id = new mongoose.Types.ObjectId('65a000000000000000000001');
const other = new mongoose.Types.ObjectId('65a000000000000000000002');
const actor = (role) => ({ _id: id, role, isWork: true, userDeleted: false, name: 'Test' });
const response = () => { const state = { status: 200 }; return { state, status(value) { state.status = value; return this; }, json(body) { state.body = body; return this; } }; };

test('ticket list and update request role-appropriate user projection without broadening ownership', async (t) => {
  let select; let filter;
  t.mock.method(Ticket, 'find', (q) => { filter = q; return { populate: (_field, fields) => { select = fields; return { sort: async () => [] }; } }; });
  t.mock.method(Ticket, 'findOneAndUpdate', (q) => { filter = q; return { populate: async (_field, fields) => { select = fields; return null; } }; });
  for (const role of ['Coordinator', 'coordinator', 'Engineer', 'engineer', 'Admin', 'admin', 'Super Admin', 'super_admin']) {
    const company = ['Admin', 'admin', 'Super Admin', 'super_admin'].includes(role);
    await tickets.getAllTickets({ user: actor(role), query: { user: String(other), role: 'Admin' } }, response());
    assert.equal(select, company ? 'name email' : 'name');
    if (!company) assert.equal(String(filter.user), String(id));
    const res = response();
    await tickets.updateTicketStatus({ user: actor(role), params: { id: String(other) }, body: { status: 'closed', user: other, role: 'Admin' } }, res);
    assert.equal(select, company ? 'name email' : 'name'); assert.equal(res.state.status, 404);
    if (!company) assert.equal(String(filter.$and[1].user), String(id));
  }
  const bounded = response(); await tickets.getAllTickets({ user: actor('purchase_manager') }, bounded);
  assert.equal(bounded.state.status, 200); assert.equal(select, 'name'); assert.equal(String(filter.user), String(id));
});

test('product creation rejects missing, mismatched and malformed related IDs before writing', async (t) => {
  let created = 0; let foundCategory = null; let subCategory = { category: other }; const guards = [];
  const session = { inTransaction: () => true, withTransaction: async (work) => work(), endSession: async () => {} };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(User, 'findOneAndUpdate', async (_filter, _update, options) => { assert.equal(options.session, session); return actor('admin'); });
  for (const [model, name] of [[Category, 'category'], [SubCategory, 'subcategory'], [Unit, 'unit']]) t.mock.method(model, 'findOneAndUpdate', async (filter, _update, options) => { assert.equal(options.session, session); assert.equal(filter.status, 'Active'); guards.push(name); return { _id: id }; });
  t.mock.method(Category, 'findById', () => ({ lean: async () => foundCategory }));
  t.mock.method(Unit, 'findById', () => ({ lean: async () => ({ _id: id }) }));
  t.mock.method(SubCategory, 'findById', () => ({ lean: async () => subCategory }));
  t.mock.method(Product, 'create', async (_docs, options) => { assert.equal(options.session, session); created++; return [{ _id: id }]; });
  t.mock.method(Product, 'exists', async () => false);
  t.mock.method(Product, 'findById', () => { const q = { populate: () => q, lean: async () => ({ _id: id }) }; return q; });
  const base = { productCode: 'P', productName: 'Test', productType: 'Service', category: String(id), unit: String(id) };
  for (const body of [{ ...base, category: [String(id)] }, { ...base, brand: [String(id)] }, { ...base, unit: false }]) {
    const res = response(); await products.product.create({ body }, res); assert.equal(res.state.status, 400);
  }
  const missing = response(); await products.product.create({ body: base }, missing); assert.equal(missing.state.status, 400);
  foundCategory = { _id: id };
  const mismatch = response(); await products.product.create({ body: { ...base, subCategory: String(id) } }, mismatch);
  assert.equal(mismatch.state.status, 400); assert.equal(created, 0);
  subCategory = { category: id };
  const valid = response(); await products.product.create({ body: { ...base, subCategory: String(id) }, user: actor('admin'), auth: { sessionVersion: 0 } }, valid);
  assert.equal(valid.state.status, 201); assert.equal(created, 1); assert.deepEqual(guards, ['category', 'subcategory', 'unit']);
});

test('inventory independently validates item and warehouse in the provided transaction session', async (t) => {
  const session = {}; let item = null; let warehouse = { _id: id }; const seen = [];
  const result = (kind, value) => ({ session: (s) => { seen.push([kind, s]); return { lean: async () => value() }; } });
  t.mock.method(Product, 'findById', () => result('item', () => item));
  t.mock.method(Warehouse, 'findById', () => result('warehouse', () => warehouse));
  await assert.rejects(() => validateIdentity({ itemType: 'Product', item: id, warehouse: id, session }), /item not found/);
  item = { _id: id }; warehouse = null;
  await assert.rejects(() => validateIdentity({ itemType: 'Product', item: id, warehouse: id, session }), /Warehouse not found/);
  warehouse = { _id: id };
  await validateIdentity({ itemType: 'Product', item: id, warehouse: id, session });
  assert.equal(seen.length, 6); assert.ok(seen.every((entry) => entry[1] === session));
});

test('inventory identity rejects forged prototype keys and malformed IDs before lookups', async (t) => {
  let reads = 0;
  t.mock.method(Product, 'findById', () => { reads++; throw new Error('unexpected read'); });
  for (const invalid of [
    { itemType: 'constructor', item: id, warehouse: id },
    { itemType: ['Product'], item: id, warehouse: id },
    { itemType: 'Product', item: [id], warehouse: id },
    { itemType: 'Product', item: id, warehouse: 'invalid' },
  ]) await assert.rejects(() => validateIdentity(invalid), /Invalid item type/);
  assert.equal(reads, 0);
});

test('all hardened route variants retain their exact action gate and source-scope guard', () => {
  const check = (router, method, path, moduleKey, action, sources) => {
    const layer = router.stack.find((entry) => entry.route?.path === path && entry.route.methods[method]);
    assert.ok(layer, `${method} ${path}`);
    const handlers = layer.route.stack.filter((entry) => entry.method === method).map((entry) => entry.handle);
    assert.ok(handlers.some((handler) => handler.rbac?.moduleKey === moduleKey && handler.rbac?.actionKey === action));
    const found = handlers.flatMap((handler) => handler.sourceScopes || []);
    for (const source of sources) assert.ok(found.includes(source), `${method} ${path} lacks ${source}`);
  };
  for (const path of ['/products', '/raw-materials', '/components']) {
    for (const [method, suffix, action] of [['get', '', 'view'], ['post', '', 'create'], ['get', '/:id', 'view'], ['put', '/:id', 'edit'], ['delete', '/:id', 'delete'], ['patch', '/:id/status', 'edit']]) {
      check(productRoutes, method, path + suffix, 'products', action, ['product_master']);
    }
    for (const [method, suffix] of [['post', ''], ['put', '/:id'], ['delete', '/:id'], ['patch', '/:id/status']]) {
      const handlers = productRoutes.stack.find((entry) => entry.route?.path === path + suffix && entry.route.methods[method]).route.stack.filter((entry) => entry.method === method).map((entry) => entry.handle);
      for (const moduleKey of ['products', 'product_categories']) assert.ok(handlers.some((handler) => handler.rbac?.moduleKey === moduleKey && handler.rbac?.actionKey === 'view'), `${method} ${path} requires ${moduleKey}:view`);
      assert.ok(handlers.some((handler) => handler.sourceScopes?.includes('product_categories')));
    }
  }
  for (const path of ['/categories', '/subcategories', '/brands', '/units', '/hsn-codes']) {
    assert.equal(settingsRoutes.stack.filter((entry) => entry.route?.path === path && entry.route.methods.post).length, 1, `${path} must not register a shadow create route`);
    for (const [method, suffix, action] of [['get', '', 'view'], ['post', '', 'create'], ['get', '/:id', 'view'], ['put', '/:id', 'edit'], ['delete', '/:id', 'delete']]) {
      check(settingsRoutes, method, path + suffix, 'product_categories', action, ['product_categories']);
    }
    for (const [method, suffix] of [['post', ''], ['put', '/:id'], ['delete', '/:id']]) {
      const handlers = settingsRoutes.stack.find((entry) => entry.route?.path === path + suffix && entry.route.methods[method]).route.stack.filter((entry) => entry.method === method).map((entry) => entry.handle);
      assert.ok(handlers.some((handler) => handler.rbac?.moduleKey === 'product_categories' && handler.rbac?.actionKey === 'view'), `${method} ${path} requires category view`);
    }
  }
  for (const [router, moduleKey, source] of [[warehouseRoutes, 'warehouse_store', 'warehouse'], [vendorRoutes, 'suppliers', 'vendor']]) {
    for (const [method, path, action] of [['get', '/', 'view'], ['post', '/', 'create'], ['get', '/:id', 'view'], ['put', '/:id', 'edit'], ['delete', '/:id', 'delete']]) check(router, method, path, moduleKey, action, [source]);
  }
  for (const [method, path, moduleKey, action] of [['get', '/', 'inventory_stock', 'view'], ['get', '/transactions', 'inventory_stock', 'view'], ['get', '/audits', 'stock_adjustment', 'view'], ['get', '/reorder-alerts', 'inventory_stock', 'view'], ['get', '/warehouse/:warehouseId', 'inventory_stock', 'view'], ['get', '/:itemType/:itemId', 'inventory_stock', 'view'], ['post', '/stock-in', 'inventory_stock', 'create'], ['post', '/stock-out', 'inventory_stock', 'create'], ['post', '/transfer', 'stock_transfer', 'create'], ['post', '/audit', 'stock_adjustment', 'create']]) check(inventoryRoutes, method, path, moduleKey, action, ['inventory', 'product_master', 'product_categories', 'warehouse']);
  for (const [router, moduleKey, source] of [[poRoutes, 'purchase_orders', 'purchase_order'], [prRoutes, 'purchase_requests', 'purchase_request'], [grnRoutes, 'goods_receipt_grn', 'grn'], [rfqRoutes, 'purchase_requests', 'rfq']]) for (const path of ['/', '/:id']) check(router, 'get', path, moduleKey, 'view', [source]);
  check(prRoutes, 'post', '/', 'purchase_requests', 'create', ['purchase_request', 'product_master']);
  check(prRoutes, 'post', '/:id/rfq', 'purchase_requests', 'create', ['purchase_request', 'rfq', 'vendor', 'product_master']);
  check(poRoutes, 'post', '/', 'purchase_orders', 'create', ['purchase_order', 'vendor', 'warehouse', 'product_master']);
  for (const [method, path, action] of [['post', '/', 'create'], ['put', '/:id/send', 'submit'], ['put', '/:id/quotation', 'submit'], ['put', '/:id/close', 'edit']]) check(rfqRoutes, method, path, 'purchase_requests', action, ['rfq', 'purchase_request', 'vendor', 'product_master']);
  check(rfqRoutes, 'post', '/:id/purchase-order', 'purchase_orders', 'create', ['purchase_order', 'rfq', 'purchase_request', 'vendor', 'product_master', 'warehouse']);
  for (const [method, path, action] of [['post', '/', 'create'], ['put', '/:id', 'edit'], ['post', '/:id/post', 'submit'], ['post', '/:id/reverse', 'edit']]) check(grnRoutes, method, path, 'goods_receipt_grn', action, ['grn', 'purchase_order', 'vendor', 'warehouse', 'product_master']);
  check(grnRoutes, 'delete', '/:id', 'goods_receipt_grn', 'delete', ['grn']);
  for (const [router, source] of [[prRoutes, 'purchase_request'], [poRoutes, 'purchase_order']]) {
    const route = router.stack.find((entry) => entry.route?.path === '/:id/status').route.stack;
    const guard = route.findIndex((entry) => entry.handle.sourceScopes?.includes(source));
    const maker = route.findIndex((entry) => entry.handle.makerChecker);
    assert.ok(guard >= 0 && maker > guard, `${source} must be scoped before maker-checker reads`);
  }
});

test('bounded master reads require warehouse-derived references while other drill-downs fail closed', async (t) => {
  const registry = { ...buildRegistryFromWorkbook(), active: true }; let available = true; let current = actor('Admin'); let reads = 0;
  const previousSecret = process.env.JWT_SECRET; process.env.JWT_SECRET = 'phase62-test-secret';
  t.after(() => { if (previousSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previousSecret; });
  t.mock.method(User, 'findById', () => ({ select: async () => current }));
  t.mock.method(PermissionRegistry, 'findOne', async () => available ? registry : null);
  t.mock.method(Role, 'findOne', async ({ key }) => ({ ...registry.roles.find((role) => role.key === key), active: true, registryVersion: registry.version, sourceChecksum: registry.source.checksum }));
  const query = () => { const q = {}; for (const method of ['select', 'populate', 'sort', 'skip', 'limit']) q[method] = () => q; q.lean = async () => []; q.then = (resolve, reject) => Promise.resolve([]).then(resolve, reject); return q; };
  t.mock.method(WarehouseMembership, 'find', () => query());
  t.mock.method(Product, 'find', () => { reads++; return query(); });
  t.mock.method(Product, 'countDocuments', async () => 0);
  for (const model of [RawMaterial, Component, Category, Warehouse, Vendor, InventoryBalance, PurchaseOrder, PurchaseRequisition, GRN, RFQ]) {
    t.mock.method(model, 'find', () => { reads++; return query(); });
  }
  for (const model of [Category, Warehouse, Vendor]) t.mock.method(model, 'countDocuments', async () => 0);
  const app = express(); app.use(express.json());
  app.use('/master', productRoutes); app.use('/settings', settingsRoutes); app.use('/warehouses', warehouseRoutes);
  app.use('/vendors', vendorRoutes); app.use('/inventory', inventoryRoutes); app.use('/po', poRoutes); app.use('/pr', prRoutes); app.use('/grn', grnRoutes); app.use('/rfq', rfqRoutes);
  const server = await new Promise((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (path, method = 'GET') => fetch(base + path, { method, headers: { authorization: `Bearer ${issueSessionToken(current)}`, ...(method !== 'GET' ? { 'content-type': 'application/json' } : {}) }, ...(method !== 'GET' ? { body: JSON.stringify({ vendorId: String(other), warehouse: String(other), items: [] }) } : {}) });
  const paths = ['/master/products?status=Active', '/settings/categories', '/warehouses', '/vendors', '/inventory?warehouse=' + other, '/po', '/pr', '/grn', '/rfq'];
  for (const role of ['Coordinator', 'coordinator', 'Engineer', 'engineer']) {
    current = actor(role);
    for (const path of paths.slice(0, 2)) { const result = await request(path); assert.equal(result.status, 200, `${role}: ${path}`); assert.deepEqual((await result.json()).data, []); }
    const ownPr = await request('/pr'); assert.equal(ownPr.status, 200, role); assert.deepEqual((await ownPr.json()).data, []);
    const beforeDenied = reads;
    for (const path of paths.slice(2).filter((path) => path !== '/pr')) assert.equal((await request(path)).status, 403, `${role}: ${path}`);
    for (const path of ['/pr', '/po', '/grn', '/rfq', '/inventory/stock-in']) assert.equal((await request(path, 'POST')).status, 403, `${role}: POST ${path}`);
    assert.equal(reads, beforeDenied);
  }
  const beforeAdmin = reads;
  for (const role of ['Admin', 'admin', 'Super Admin', 'super_admin']) {
    current = actor(role);
    for (const path of paths) assert.equal((await request(path)).status, 200, `${role}: ${path}`);
    assert.equal((await request('/inventory?warehouse=not-an-id')).status, 400, role);
    assert.equal((await request('/inventory?itemType=constructor')).status, 400, role);
  }
  assert.equal(reads - beforeAdmin, 36);
  current = actor('sales_manager'); assert.equal((await request('/master/products')).status, 403);
  current = actor('Admin'); available = false; assert.equal((await request('/master/products')).status, 503);
  assert.equal(reads - beforeAdmin, 36);
});
require('./helpers/mockEmptyPermissionConfiguration');
