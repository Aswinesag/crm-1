const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const express = require('express');
const http = require('http');

const productMasterRoutes = require('../routes/productMasterRoutes');
const productSettingRoutes = require('../routes/productSettingRoutes');
const leadRoutes = require('../routes/leads');
const quotationRoutes = require('../routes/quotationRoutes');
const purchaseRequisitionRoutes = require('../routes/purchaseRequisitionRoutes');
const purchaseOrderRoutes = require('../routes/purchaseOrderRoutes');
const grnRoutes = require('../routes/grnRoutes');
const rfqRoutes = require('../routes/rfqRoutes');
const inventoryRoutes = require('../routes/inventoryRoutes');
const stockRoutes = require('../routes/stockRoutes');
const stockMovementRoutes = require('../routes/stockMovementRoutes');
const stockIssueRoutes = require('../routes/stockIssue/stockIssueRoutes');
const materialRoutes = require('../routes/materialRoutes');
const warehouseRoutes = require('../routes/warehouseRoutes');
const procurementRoutes = require('../routes/procurement');
const vendorRoutes = require('../routes/vendor/vendorRoutes');
const vendorMaterialRoutes = require('../routes/vendorMaterialRoutes');
const alertRoutes = require('../routes/alertRoutes');
const dashboardRoutes = require('../routes/dashboardRoutes');
const inventoryDashboardRoutes = require('../routes/inventoryDashboardRoutes');
const { createAuthorizeMiddleware } = require('../middleware/authorize');
const { createNoSelfApproval, createWorkflowAuthorize, createConditionalAuthorize, statusAction } = require('../middleware/authorizeWorkflow');
const PurchaseOrder = require('../models/PurchaseOrder');
const Vendor = require('../models/Vendor');
const RawMaterial = require('../models/RawMaterial');
const purchaseOrderController = require('../controllers/purchaseOrder/purchaseOrderController');
const { validateCanonicalLines } = require('../services/procurementIdentityService');
const leadController = require('../controllers/leadController');
const Lead = require('../models/Lead');
const PermissionRegistry = require('../models/PermissionRegistry');
const XLSX = require('xlsx');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { hasQuotationContent } = require('../utils/leadQuotationFields');
const User = require('../models/User');
const Role = require('../models/Role');
const { issueSessionToken } = require('../utils/authSession');
const { buildRegistryFromWorkbook } = require('../services/rbacRegistryService');

const allRouters = [
  productMasterRoutes, productSettingRoutes, leadRoutes, quotationRoutes,
  purchaseRequisitionRoutes, purchaseOrderRoutes, grnRoutes, rfqRoutes,
  inventoryRoutes, stockRoutes, stockMovementRoutes, stockIssueRoutes,
  materialRoutes, warehouseRoutes, procurementRoutes, vendorRoutes,
  vendorMaterialRoutes, alertRoutes, dashboardRoutes, inventoryDashboardRoutes,
];

const routeFor = (router, method, path) => {
  const layer = router.stack.find((entry) => entry.route
    && entry.route.path === path
    && entry.route.methods[method]);
  assert.ok(layer, `route ${method.toUpperCase()} ${path} must exist`);
  return layer.route.stack;
};

const hasGlobalProtect = (router) => router.stack.some((entry) => !entry.route && entry.handle?.name === 'protect');
const globalRbac = (router) => router.stack.find((entry) => !entry.route && entry.handle?.rbac)?.handle.rbac;
const response = () => {
  const state = { statusCode: 200, payload: null, next: false };
  return { state, res: { status(code) { state.statusCode = code; return this; }, json(payload) { state.payload = payload; return this; } } };
};

const invokeWithoutToken = (router, method, path) => new Promise((resolve, reject) => {
  const app = express();
  app.use('/', router);
  const server = app.listen(0, '127.0.0.1', () => {
    const request = http.request({ hostname: '127.0.0.1', port: server.address().port, path, method }, (result) => {
      result.resume();
      result.on('end', () => {
        server.close((error) => error ? reject(error) : resolve(result.statusCode));
      });
    });
    request.on('error', (error) => server.close(() => reject(error)));
    request.end();
  });
});

const assertRbac = (router, method, path, moduleKey, actionKey) => {
  const stack = routeFor(router, method, path);
  const routeRbac = stack.find((entry) => entry.method === method && entry.handle.rbac)?.handle.rbac;
  assert.deepEqual(routeRbac || globalRbac(router), { moduleKey, actionKey }, `${method} ${path}`);
};

const assertWorkflow = (router, method, path, moduleKey, makerCheckerField) => {
  const stack = routeFor(router, method, path);
  assert.deepEqual(stack.find((entry) => entry.handle.rbacWorkflow)?.handle.rbacWorkflow, { moduleKey }, `${method} ${path}`);
  assert.deepEqual(stack.find((entry) => entry.handle.makerChecker)?.handle.makerChecker, { actorField: makerCheckerField }, `${method} ${path}`);
};

const assertCrud = (router, paths, moduleKey, { status = false } = {}) => {
  for (const path of paths) {
    const detailPath = path === '/' ? '/:id' : `${path}/:id`;
    assertRbac(router, 'get', path, moduleKey, 'view');
    assertRbac(router, 'post', path, moduleKey, 'create');
    assertRbac(router, 'get', detailPath, moduleKey, 'view');
    assertRbac(router, 'put', detailPath, moduleKey, 'edit');
    assertRbac(router, 'delete', detailPath, moduleKey, 'delete');
    if (status) assertRbac(router, 'patch', `${detailPath}/status`, moduleKey, 'edit');
  }
};

test('every Phase 3.3.3 business route authenticates and invokes RBAC before its controller', () => {
  for (const router of allRouters) {
    for (const layer of router.stack.filter((entry) => entry.route)) {
      const handlers = layer.route.stack;
      const protectedByRoute = handlers.some((entry) => entry.handle?.name === 'protect');
      assert.ok(hasGlobalProtect(router) || protectedByRoute, `${layer.route.path} lacks protect middleware`);
      const globallyAuthorized = Boolean(globalRbac(router));
      assert.ok(globallyAuthorized || handlers.some((entry) => entry.handle.rbac || entry.handle.rbacWorkflow), `${layer.route.path} lacks RBAC middleware`);
      const controllerIndex = handlers.length - 1;
      const authorizationIndex = handlers.findIndex((entry) => entry.handle.rbac || entry.handle.rbacWorkflow);
      assert.ok(globallyAuthorized || (authorizationIndex >= 0 && authorizationIndex < controllerIndex), `${layer.route.path} authorizes before controller`);
    }
  }
});

test('actual Express routers reject unauthenticated core-module requests before controller execution', async () => {
  const cases = [
    [productMasterRoutes, 'GET', '/products'],
    [productSettingRoutes, 'GET', '/categories'],
    [vendorRoutes, 'GET', '/'],
    [leadRoutes, 'GET', '/'],
    [quotationRoutes, 'GET', '/'],
    [purchaseRequisitionRoutes, 'GET', '/'],
    [purchaseOrderRoutes, 'GET', '/'],
    [grnRoutes, 'GET', '/'],
    [rfqRoutes, 'GET', '/'],
    [inventoryRoutes, 'GET', '/'],
    [warehouseRoutes, 'GET', '/'],
    [materialRoutes, 'GET', '/'],
    [stockRoutes, 'GET', '/transactions'],
    [stockMovementRoutes, 'GET', '/'],
    [stockIssueRoutes, 'GET', '/'],
    [procurementRoutes, 'GET', '/all-pr'],
    [vendorMaterialRoutes, 'GET', '/'],
    [alertRoutes, 'GET', '/low-stock'],
    [dashboardRoutes, 'GET', '/summary'],
    [inventoryDashboardRoutes, 'GET', '/inventory'],
  ];
  for (const [router, method, path] of cases) {
    assert.equal(await invokeWithoutToken(router, method, path), 401, `${method} ${path}`);
  }
});

test('core CRUD, alternate routes, and specialized inventory actions use exact canonical permissions', () => {
  assertCrud(productMasterRoutes, ['/products', '/raw-materials', '/components'], 'products', { status: true });
  assertCrud(productSettingRoutes, ['/categories', '/subcategories', '/brands', '/units', '/hsn-codes'], 'product_categories');
  assertCrud(vendorRoutes, ['/'], 'suppliers');
  assertRbac(vendorRoutes, 'put', '/:vendorId/materials', 'suppliers', 'edit');
  assertRbac(vendorMaterialRoutes, 'get', '/', 'suppliers', 'view');
  assertRbac(vendorMaterialRoutes, 'get', '/material/:materialId', 'suppliers', 'view');
  assertRbac(vendorMaterialRoutes, 'get', '/vendor/:vendorId', 'suppliers', 'view');
  assertRbac(vendorMaterialRoutes, 'get', '/:id', 'suppliers', 'view');
  assertRbac(vendorMaterialRoutes, 'post', '/', 'suppliers', 'create');
  assertRbac(vendorMaterialRoutes, 'put', '/:id', 'suppliers', 'edit');
  assertRbac(vendorMaterialRoutes, 'delete', '/:id', 'suppliers', 'delete');
  for (const path of ['/', '/search', '/:id']) assertRbac(materialRoutes, 'get', path, 'products', 'view');
  assertRbac(materialRoutes, 'post', '/', 'products', 'create');
  assertRbac(materialRoutes, 'put', '/:id', 'products', 'edit');
  assertRbac(materialRoutes, 'delete', '/:id', 'products', 'delete');
  assertCrud(warehouseRoutes, ['/'], 'warehouse_store');

  assertRbac(inventoryRoutes, 'get', '/', 'inventory_stock', 'view');
  assertRbac(inventoryRoutes, 'get', '/transactions', 'inventory_stock', 'view');
  assertRbac(inventoryRoutes, 'get', '/audits', 'stock_adjustment', 'view');
  assertRbac(inventoryRoutes, 'post', '/stock-in', 'inventory_stock', 'create');
  assertRbac(inventoryRoutes, 'post', '/stock-out', 'inventory_stock', 'create');
  assertRbac(inventoryRoutes, 'post', '/transfer', 'stock_transfer', 'create');
  assertRbac(inventoryRoutes, 'post', '/audit', 'stock_adjustment', 'create');
  assertRbac(stockRoutes, 'post', '/in', 'inventory_stock', 'create');
  assertRbac(stockRoutes, 'post', '/out', 'inventory_stock', 'create');
  assertRbac(stockRoutes, 'get', '/transactions', 'inventory_stock', 'view');
  for (const path of ['/', '/:id', '/material/:materialId']) assertRbac(stockMovementRoutes, 'get', path, 'inventory_stock', 'view');
  assertRbac(stockIssueRoutes, 'post', '/', 'inventory_stock', 'create');
  assertRbac(stockIssueRoutes, 'get', '/', 'inventory_stock', 'view');
  assertRbac(stockIssueRoutes, 'get', '/:id', 'inventory_stock', 'view');
  assertRbac(alertRoutes, 'get', '/low-stock', 'inventory_stock', 'view');
  for (const path of ['/summary', '/recent-transactions', '/stock-overview', '/top-materials', '/monthly-report', '/low-stock-list']) {
    assertRbac(dashboardRoutes, 'get', path, 'inventory_stock', 'view');
  }
  assertRbac(inventoryDashboardRoutes, 'get', '/inventory', 'inventory_stock', 'view');
});

test('sales and procurement workflows use view/create/edit/delete/submit/approve/assign permissions', () => {
  assertRbac(leadRoutes, 'get', '/', 'leads', 'view');
  assertRbac(leadRoutes, 'post', '/', 'leads', 'create');
  assert.ok(routeFor(leadRoutes, 'post', '/').some((entry) => entry.handle.rbacConditional?.moduleKey === 'leads' && entry.handle.rbacConditional?.actionKey === 'assign'));
  assertRbac(leadRoutes, 'post', '/upload-Leads', 'leads', 'create');
  assertRbac(leadRoutes, 'put', '/:id', 'leads', 'edit');
  assert.deepEqual(routeFor(leadRoutes, 'put', '/:id').find((entry) => entry.handle.rbacConditional)?.handle.rbacConditional, {
    moduleKey: 'quotations', actionKey: 'edit',
  });
  assertRbac(leadRoutes, 'put', '/:id/delivery', 'leads', 'edit');
  assertRbac(leadRoutes, 'delete', '/:id', 'leads', 'delete');
  assertRbac(leadRoutes, 'post', '/:id/notes', 'leads', 'edit');
  assertRbac(leadRoutes, 'put', '/update-assigned-to/:id', 'leads', 'assign');
  assertRbac(leadRoutes, 'post', '/send-quotation/:id', 'leads', 'edit');
  assert.deepEqual(routeFor(leadRoutes, 'post', '/send-quotation/:id').filter((entry) => entry.handle.rbac).map((entry) => entry.handle.rbac), [
    { moduleKey: 'leads', actionKey: 'edit' }, { moduleKey: 'quotations', actionKey: 'submit' },
  ]);
  assertRbac(quotationRoutes, 'get', '/', 'quotations', 'view');
  assertRbac(quotationRoutes, 'post', '/sendQuotation/:id', 'quotations', 'submit');

  assertRbac(purchaseRequisitionRoutes, 'post', '/', 'purchase_requests', 'create');
  assertRbac(purchaseRequisitionRoutes, 'get', '/', 'purchase_requests', 'view');
  assertRbac(purchaseRequisitionRoutes, 'get', '/:id', 'purchase_requests', 'view');
  assertWorkflow(purchaseRequisitionRoutes, 'put', '/:id/status', 'purchase_requests', 'requestedBy');
  assertRbac(purchaseRequisitionRoutes, 'post', '/:id/rfq', 'purchase_requests', 'create');
  assertRbac(purchaseOrderRoutes, 'post', '/', 'purchase_orders', 'create');
  assertRbac(purchaseOrderRoutes, 'get', '/', 'purchase_orders', 'view');
  assertRbac(purchaseOrderRoutes, 'get', '/:id', 'purchase_orders', 'view');
  assertWorkflow(purchaseOrderRoutes, 'put', '/:id/status', 'purchase_orders', 'createdBy');
  assertRbac(rfqRoutes, 'post', '/', 'purchase_requests', 'create');
  for (const path of ['/', '/:id']) assertRbac(rfqRoutes, 'get', path, 'purchase_requests', 'view');
  assertRbac(rfqRoutes, 'put', '/:id/send', 'purchase_requests', 'submit');
  assertRbac(rfqRoutes, 'put', '/:id/quotation', 'purchase_requests', 'submit');
  assertRbac(rfqRoutes, 'put', '/:id/close', 'purchase_requests', 'edit');
  assert.deepEqual(routeFor(rfqRoutes, 'post', '/:id/purchase-order').filter((entry) => entry.handle.rbac).map((entry) => entry.handle.rbac), [
    { moduleKey: 'purchase_orders', actionKey: 'create' },
    { moduleKey: 'purchase_requests', actionKey: 'view' },
    { moduleKey: 'suppliers', actionKey: 'view' },
    { moduleKey: 'products', actionKey: 'view' },
    { moduleKey: 'warehouse_store', actionKey: 'view' },
  ]);
  assertRbac(procurementRoutes, 'get', '/auto-pr', 'purchase_requests', 'create');
  assertRbac(procurementRoutes, 'get', '/all-pr', 'purchase_requests', 'view');
  assertRbac(procurementRoutes, 'put', '/approve-pr/:id', 'purchase_requests', 'approve');
  assertRbac(grnRoutes, 'post', '/', 'goods_receipt_grn', 'create');
  assertRbac(grnRoutes, 'get', '/', 'goods_receipt_grn', 'view');
  assertRbac(grnRoutes, 'get', '/:id', 'goods_receipt_grn', 'view');
  assertRbac(grnRoutes, 'put', '/:id', 'goods_receipt_grn', 'edit');
  assertRbac(grnRoutes, 'delete', '/:id', 'goods_receipt_grn', 'delete');
  assertRbac(grnRoutes, 'post', '/:id/post', 'goods_receipt_grn', 'submit');
  assertRbac(grnRoutes, 'post', '/:id/reverse', 'goods_receipt_grn', 'edit');
});

test('conditional workflow authorization fails closed and invokes the exact selected action', async () => {
  const calls = [];
  const authorize = createAuthorizeMiddleware(async (input) => {
    calls.push([input.moduleKey, input.actionKey]);
    return { allowed: true, roleKey: 'admin', registryVersion: 'rbac-workbook-v1' };
  });
  const workflow = createWorkflowAuthorize(authorize)('purchase_orders', statusAction({ APPROVED: 'approve', SENT: 'submit' }));
  const allowed = response();
  await workflow({ user: { _id: 'actor' }, body: { status: 'APPROVED' } }, allowed.res, () => { allowed.state.next = true; });
  assert.equal(allowed.state.next, true);
  assert.deepEqual(calls, [['purchase_orders', 'approve']]);

  const invalid = response();
  await workflow({ user: { _id: 'actor' }, body: { status: 'UNKNOWN' } }, invalid.res, () => {});
  assert.equal(invalid.state.statusCode, 400);

  const unavailable = createWorkflowAuthorize(createAuthorizeMiddleware(async () => ({ allowed: false, status: 503 })))('purchase_orders', () => 'approve');
  const unavailableResult = response();
  await unavailable({ user: { _id: 'actor' }, body: {} }, unavailableResult.res, () => {});
  assert.equal(unavailableResult.state.statusCode, 503);
});

test('maker-checker uses persisted ownership, not request-body spoofing', async () => {
  const creator = new mongoose.Types.ObjectId();
  const approver = new mongoose.Types.ObjectId();
  const Model = {
    findById: () => ({ select: async () => ({ requestedBy: creator }) }),
  };
  const middleware = createNoSelfApproval({ Model, actorField: 'requestedBy' });
  const blocked = response();
  await middleware({ user: { _id: creator }, params: { id: 'record' }, body: { requestedBy: approver } }, blocked.res, () => { blocked.state.next = true; });
  assert.equal(blocked.state.statusCode, 403);
  assert.equal(blocked.state.next, false);

  const permitted = response();
  await middleware({ user: { _id: approver }, params: { id: 'record' }, body: { requestedBy: creator } }, permitted.res, () => { permitted.state.next = true; });
  assert.equal(permitted.state.next, true);
});

test('direct Purchase Order creation ignores a client-supplied approved status', async () => {
  const originalVendorExists = Vendor.exists;
  const originalMaterialExists = RawMaterial.exists;
  const originalCreate = PurchaseOrder.create;
  const vendorId = new mongoose.Types.ObjectId();
  const materialId = new mongoose.Types.ObjectId();
  Vendor.exists = async () => true;
  RawMaterial.exists = async () => true;
  PurchaseOrder.create = async (payload) => payload;
  try {
    const result = response();
    await purchaseOrderController.createPurchaseOrder({
      user: { _id: 'server-actor' },
      body: { vendorId, items: [{ itemType: 'RawMaterial', item: materialId, quantity: 1 }], status: 'APPROVED' },
    }, result.res);
    assert.equal(result.state.statusCode, 201);
    assert.equal(result.state.payload.data.status, 'DRAFT');
    assert.equal(result.state.payload.data.createdBy, 'server-actor');
  } finally {
    Vendor.exists = originalVendorExists;
    RawMaterial.exists = originalMaterialExists;
    PurchaseOrder.create = originalCreate;
  }
});

test('direct Purchase Orders reject forged line lineage, receipt counts and prototype item types', async (t) => {
  const vendor = new mongoose.Types.ObjectId(), material = new mongoose.Types.ObjectId(); let writes = 0;
  t.mock.method(Vendor, 'exists', async () => true);
  t.mock.method(RawMaterial, 'exists', async () => true);
  t.mock.method(PurchaseOrder, 'create', async () => { writes++; return {}; });
  const base = { itemType: 'RawMaterial', item: material, quantity: 1 };
  for (const field of ['_id', 'sourcePR', 'sourcePRLine', 'sourceRFQ', 'sourceRFQLine', 'sourceQuotation', 'receivedQuantity']) {
    const result = response();
    await purchaseOrderController.createPurchaseOrder({ user: { _id: vendor }, body: { vendorId: vendor, items: [{ ...base, [field]: field === 'receivedQuantity' ? 1 : material }] } }, result.res);
    assert.equal(result.state.statusCode, 400, field);
  }
  for (const bad of [{ ...base, itemType: 'constructor' }, { ...base, item: [material] }]) {
    const result = response(); await purchaseOrderController.createPurchaseOrder({ user: { _id: vendor }, body: { vendorId: vendor, items: [bad] } }, result.res);
    assert.equal(result.state.statusCode, 400);
  }
  assert.equal(writes, 0);
});

test('requisition item identity rejects prototype keys and malformed references before lookups', async (t) => {
  let reads = 0; t.mock.method(RawMaterial, 'findById', () => { reads++; throw Error('unexpected lookup'); });
  const id = new mongoose.Types.ObjectId();
  for (const line of [null, { itemType: 'constructor', item: id }, { itemType: ['RawMaterial'], item: id }, { itemType: 'RawMaterial', item: [id] }]) {
    await assert.rejects(validateCanonicalLines([line]), /Invalid canonical procurement item identity/);
  }
  assert.equal(reads, 0);
});

test('lead record scope also applies to deleted lists, assignment, deletion and quotation sending', async () => {
  const originalFind = Lead.find; const originalFindOne = Lead.findOne;
  const actor = { _id: new mongoose.Types.ObjectId(), role: 'Coordinator', name: 'Scoped Coordinator' };
  let observedQuery; let writes = 0;
  Lead.find = (query) => { observedQuery = query; return { sort: async () => [] }; };
  const originalSession = mongoose.startSession;
  mongoose.startSession = async () => ({ withTransaction: async (fn) => fn(), endSession: async () => {} });
  Lead.findOne = () => ({ session: async () => null, then: (resolve) => resolve(null) });
  try {
    const list = response(); await leadController.getdeletedLeads({ user: actor }, list.res);
    assert.equal(list.state.statusCode, 200); assert.equal(observedQuery.$and[1].status, 'deleted');
    assert.equal(String(observedQuery.$and[0].coordinator_id), String(actor._id));
    assert.equal(observedQuery.$or, undefined);
    for (const controller of [leadController.deleteLead, leadController.updateAssignedTo, leadController.sendQuotation]) {
      const result = response(); await controller({ params: { id: 'other' }, user: actor, body: {} }, result.res);
      assert.equal(result.state.statusCode, 404);
    }
    assert.equal(writes, 0);
  } finally { Lead.find = originalFind; Lead.findOne = originalFindOne; mongoose.startSession = originalSession; }
});

test('quotation editor fields and status select the additional create or edit gate', async () => {
  const calls = [];
  const authorize = createAuthorizeMiddleware(async (input) => { calls.push([input.moduleKey, input.actionKey]); return { allowed: false, status: 403 }; });
  for (const [action, body] of [['edit', { pumpModel: 'Model A' }], ['edit', { flowm: '' }], ['edit', { status: 'Quotation Sent' }], ['create', { price: 12 }]]) {
    const gate = createConditionalAuthorize(authorize)('quotations', action, (req) => hasQuotationContent(req.body, { includeEmpty: action === 'edit' }));
    const result = response(); await gate({ user: { _id: 'actor' }, body }, result.res, () => { result.state.next = true; });
    assert.equal(result.state.statusCode, 403); assert.equal(result.state.next, false);
  }
  assert.deepEqual(calls, [['quotations', 'edit'], ['quotations', 'edit'], ['quotations', 'edit'], ['quotations', 'create']]);
  assert.equal(hasQuotationContent({ pumpModel: '' }, { includeEmpty: false }), false);
  assert.equal(hasQuotationContent({ company: 'Customer' }), false);
  assert.deepEqual(routeFor(leadRoutes, 'post', '/').find((entry) => entry.handle.rbacConditional).handle.rbacConditional, { moduleKey: 'quotations', actionKey: 'create' });
});

test('spreadsheet quotation import fails closed before any lead write when registry is unavailable', async () => {
  const original = PermissionRegistry.findOne; const originalExists = Lead.exists; let writes = 0;
  PermissionRegistry.findOne = async () => null;
  Lead.exists = async () => { writes++; return false; };
  try {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([{ name: 'Lead', email: 'lead@example.test', pumpModel: 'Model A' }]), 'Leads');
    const data = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    const result = response();
    await leadController.uploadLeads({ files: { excel: { name: 'leads.xlsx', data } }, user: { _id: '507f1f77bcf86cd799439011', role: 'Engineer' } }, result.res);
    assert.equal(result.state.statusCode, 503); assert.equal(writes, 0);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-lead-import-test-'));
    const tempFilePath = path.join(dir, 'leads.xlsx');
    try {
      fs.writeFileSync(tempFilePath, data);
      const tempResult = response();
      await leadController.uploadLeads({ files: { excel: { name: 'leads.xlsx', data: Buffer.alloc(0), tempFilePath } }, user: { _id: '507f1f77bcf86cd799439011', role: 'Engineer' } }, tempResult.res);
      assert.equal(tempResult.state.statusCode, 503); assert.equal(writes, 0);
    } finally { if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath); fs.rmdirSync(dir); }
  } finally { PermissionRegistry.findOne = original; Lead.exists = originalExists; }
});

test('actual lead routes check quotation create/edit after leads permission before writes', async () => {
  const originals = { user: User.findById, role: Role.findOne, registry: PermissionRegistry.findOne, lead: Lead.findOne };
  const secret = process.env.JWT_SECRET; process.env.JWT_SECRET = 'lead-http-security-test';
  const registry = { ...buildRegistryFromWorkbook(), active: true };
  const actor = { _id: '507f1f77bcf86cd799439011', role: 'Coordinator', isWork: true, userDeleted: false, sessionVersion: 0 };
  let checks = 0; let writes = 0;
  User.findById = () => ({ select: async () => actor });
  Role.findOne = async ({ key }) => ({ ...registry.roles.find((role) => role.key === key), active: true, registryVersion: registry.version, sourceChecksum: registry.source.checksum });
  PermissionRegistry.findOne = async () => (++checks % 3 ? registry : null);
  Lead.findOne = async () => { writes++; throw Error('Must not reach controller'); };
  const app = express(); app.use(express.json()); app.use('/api/leads', leadRoutes);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    for (const [method, path, body] of [['POST', '/', { price: 10 }], ['PUT', '/507f1f77bcf86cd799439012', { pumpModel: 'Model A' }]]) {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/api/leads${path}`, { method, headers: { authorization: `Bearer ${issueSessionToken(actor)}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
      assert.equal(res.status, 503); assert.equal(writes, 0);
    }
    assert.equal(checks, 6);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    User.findById = originals.user; Role.findOne = originals.role; PermissionRegistry.findOne = originals.registry; Lead.findOne = originals.lead;
    if (secret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = secret;
  }
});
require('./helpers/mockEmptyPermissionConfiguration');
