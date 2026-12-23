// Mocks and loopback HTTP only. No database or payment provider is contacted.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const Role = require('../models/Role');
const Registry = require('../models/PermissionRegistry');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const Subscription = require('../models/Subscription');
const PurchaseBill = require('../models/PurchaseBill');
const PurchaseOrder = require('../models/PurchaseOrder');
const SupplierPayment = require('../models/SupplierPayment');
const AccountsPayable = require('../models/AccountsPayable');
const Vendor = require('../models/Vendor');
const { buildRegistryFromWorkbook } = require('../services/rbacRegistryService');
const { issueSessionToken } = require('../utils/authSession');
const billService = require('../services/purchaseBillService');
const supplierService = require('../services/supplierPaymentService');
const payableService = require('../services/accountsPayableService');
const billController = require('../controllers/purchaseBillController');
const paymentController = require('../controllers/paymentController');
const subscriptionController = require('../controllers/subscriptionController');
const availability = require('../services/roleAvailabilityService');
const billRoutes = require('../routes/purchaseBillRoutes');
const payableRoutes = require('../routes/accountsPayableRoutes');
const supplierRoutes = require('../routes/supplierPaymentRoutes');
const invoiceRoutes = require('../routes/invoiceRoutes');
const paymentRoutes = require('../routes/paymentRoutes');
const subscriptionRoutes = require('../routes/subscriptionRoutes');

const id = new mongoose.Types.ObjectId('65abcdefabcdefabcdef0001');
const other = new mongoose.Types.ObjectId('65abcdefabcdefabcdef0002');
const actor = (role) => ({ _id: id, role, isWork: true, userDeleted: false });
const response = () => { const state = { status: 200 }; return { state, status(value) { state.status = value; return this; }, json(body) { state.body = body; return this; } }; };

test('finance route guards cover all handlers without changing the runtime role gate', () => {
  for (const router of [billRoutes, payableRoutes, supplierRoutes, invoiceRoutes, paymentRoutes, subscriptionRoutes]) {
    const global = router.stack.filter((layer) => !layer.route).map((layer) => layer.handle);
    for (const layer of router.stack.filter((entry) => entry.route)) {
      for (const method of Object.keys(layer.route.methods)) {
        const handlers = [...global, ...layer.route.stack.filter((entry) => entry.method === method).map((entry) => entry.handle)];
        const scopeIndex = handlers.findIndex((handler) => handler.sourceScopes?.length);
        assert.ok(scopeIndex >= 0 && scopeIndex < handlers.length - 1, `${method} ${layer.route.path}`);
        assert.ok(handlers.findIndex((handler) => handler.rbac) < scopeIndex, 'workbook action checked before scope');
      }
    }
  }
  for (const role of ['manager', 'sales_manager', 'sales_executive', 'purchase_manager', 'purchase_executive', 'production_manager', 'inventory_store_manager', 'accounts_finance', 'dispatch_logistics', 'ticket_support_product_developer']) {
    assert.equal(availability.isRuntimeRoleSupported(role), true); assert.equal(availability.isAssignableRole(role), true);
  }
});

test('finance HTTP routes deny bounded roles and malformed filters before finance reads', async (t) => {
  const registry = { ...buildRegistryFromWorkbook(), active: true }; let current = actor('Admin'); let available = true; let reads = 0;
  const priorSecret = process.env.JWT_SECRET; process.env.JWT_SECRET = 'phase63-unit-secret';
  t.after(() => { if (priorSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = priorSecret; });
  t.mock.method(User, 'findById', () => ({ select: async () => current }));
  t.mock.method(Registry, 'findOne', async () => available ? registry : null);
  t.mock.method(Role, 'findOne', async ({ key }) => ({ ...registry.roles.find((entry) => entry.key === key), active: true, registryVersion: registry.version, sourceChecksum: registry.source.checksum }));
  const query = () => { const q = {}; for (const method of ['populate', 'sort', 'skip', 'limit']) q[method] = () => q; q.lean = async () => []; q.then = (resolve, reject) => Promise.resolve([]).then(resolve, reject); return q; };
  for (const model of [Invoice, Payment, SubscriptionPlan, PurchaseBill, SupplierPayment, AccountsPayable]) t.mock.method(model, 'find', () => { reads++; return query(); });
  for (const model of [Invoice, Payment, PurchaseBill, SupplierPayment, AccountsPayable]) t.mock.method(model, 'countDocuments', async () => 0);
  const app = express(); app.use(express.json());
  app.use('/invoices', invoiceRoutes); app.use('/payments', paymentRoutes); app.use('/subscriptions', subscriptionRoutes);
  app.use('/bills', billRoutes); app.use('/supplier-payments', supplierRoutes); app.use('/payables', payableRoutes);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (path, method = 'GET') => fetch(base + path, { method, headers: { authorization: `Bearer ${issueSessionToken(current)}`, ...(method !== 'GET' ? { 'content-type': 'application/json' } : {}) }, ...(method !== 'GET' ? { body: JSON.stringify({ invoiceId: String(other), supplier: String(other), allocations: [] }) } : {}) });
  const paths = ['/invoices', '/payments', '/subscriptions/plans', '/bills', '/supplier-payments', '/payables'];
  for (const role of ['Coordinator', 'coordinator', 'Engineer', 'engineer']) {
    current = actor(role);
    for (const path of paths) assert.equal((await request(path)).status, 403, `${role} ${path}`);
    for (const path of ['/bills', '/supplier-payments', '/payments/razorpay/order', '/subscriptions/purchase']) assert.equal((await request(path, 'POST')).status, 403, `${role} POST ${path}`);
  }
  assert.equal(reads, 0);
  for (const role of ['Admin', 'admin', 'Super Admin', 'super_admin']) {
    current = actor(role);
    for (const path of paths) assert.equal((await request(path)).status, 200, `${role} ${path}`);
    for (const path of ['/bills?supplier=invalid', '/supplier-payments?supplier=invalid', '/payables?supplier=invalid', '/payables/aging?supplier=invalid']) assert.equal((await request(path)).status, 400, `${role} ${path}`);
  }
  assert.equal(reads, 24);
  current = actor('accounts_finance'); assert.equal((await request('/invoices')).status, 403);
  current = actor('Admin'); available = false; assert.equal((await request('/invoices')).status, 503);
  assert.equal(reads, 24);
});

test('Purchase Bill preview rejects mismatched, missing and malformed supplier or PO references', async (t) => {
  let foundVendor = false;
  const po = { _id: id, status: 'APPROVED', vendorId: id, items: [] };
  t.mock.method(PurchaseOrder, 'findById', () => ({ populate: () => ({ session: async () => po }) }));
  t.mock.method(Vendor, 'exists', () => ({ session: async () => foundVendor }));
  await assert.rejects(() => billService.preview({ purchaseOrder: [String(id)], supplier: String(id) }), /Valid Purchase Order/);
  await assert.rejects(() => billService.preview({ purchaseOrder: String(id), supplier: String(other) }), /Supplier must match/);
  await assert.rejects(() => billService.preview({ purchaseOrder: String(id), supplier: String(id) }), /Supplier not found/);
  foundVendor = true;
  await assert.rejects(() => billService.preview({ purchaseOrder: String(id), supplier: String(id), lines: [] }), /At least one bill line/);
});

test('Purchase Bill submission rechecks the PO and supplier in the transaction session', async (t) => {
  const session = { withTransaction: async (fn) => fn(), endSession: async () => {} };
  let matched = 0; let saved = false; let supplier = other; let seenSession;
  const bill = { _id: id, status: 'DRAFT', purchaseOrder: id, supplier: id, currency: 'INR', save: async () => { saved = true; } };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(PurchaseBill, 'findById', () => ({ session: async () => bill }));
  t.mock.method(PurchaseOrder, 'updateOne', async (_filter, _update, options) => { seenSession = options.session; return { matchedCount: matched }; });
  t.mock.method(PurchaseOrder, 'findById', () => ({ session: async (value) => { assert.equal(value, session); return { _id: id, status: 'APPROVED', vendorId: supplier }; } }));
  t.mock.method(Vendor, 'exists', () => ({ session: async () => false }));
  await assert.rejects(() => billService.submit(String(id), other), /Purchase Order not found/);
  matched = 1;
  await assert.rejects(() => billService.submit(String(id), other), /Supplier must match/);
  supplier = id;
  await assert.rejects(() => billService.submit(String(id), other), /Supplier not found/);
  assert.equal(seenSession, session); assert.equal(saved, false);
});

test('supplier payment preview rejects duplicate, malformed and inconsistent allocations', async (t) => {
  t.mock.method(Vendor, 'exists', () => ({ session: async () => true }));
  let rows = [];
  t.mock.method(AccountsPayable, 'find', () => ({ populate: () => ({ session: async () => rows }) }));
  const base = { supplier: String(id), paymentMethod: 'CASH', idempotencyKey: 'test', totalAmount: 2 };
  await assert.rejects(() => supplierService.preview({ ...base, allocations: [{ accountsPayable: String(id), amount: 1 }, { accountsPayable: String(id).toUpperCase(), amount: 1 }] }), /only once/);
  await assert.rejects(() => supplierService.preview({ ...base, allocations: [{ accountsPayable: [String(id)], amount: 2 }] }), /only once/);
  await assert.rejects(() => supplierService.preview({ ...base, allocations: [{ accountsPayable: String(id), amount: 2 }] }), /not found/);
  rows = [{ _id: id, supplier: other, currency: 'INR', outstandingAmountMinor: 200, status: 'OPEN', purchaseBill: { _id: other, supplier: other, currency: 'INR', status: 'APPROVED' } }];
  await assert.rejects(() => supplierService.preview({ ...base, allocations: [{ accountsPayable: String(id), amount: 2 }] }), /selected supplier/);
  rows[0].supplier = id; rows[0].purchaseBill.supplier = id; rows[0].purchaseBill.status = 'DRAFT';
  await assert.rejects(() => supplierService.preview({ ...base, allocations: [{ accountsPayable: String(id), amount: 2 }] }), /approved Purchase Bills/);
});

test('failed conditional bill update aborts supplier payment transaction callback', async (t) => {
  const session = { withTransaction: async (fn) => fn(), endSession: async () => {} }; let savedPayment = false; let filter;
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(SupplierPayment, 'findOne', () => ({ then: (resolve, reject) => Promise.resolve(null).then(resolve, reject), session: async () => null }));
  t.mock.method(SupplierPayment.prototype, 'save', async () => { savedPayment = true; });
  t.mock.method(Vendor, 'exists', () => ({ session: async () => true }));
  t.mock.method(AccountsPayable, 'updateOne', async () => ({ matchedCount: 1 }));
  const bill = { _id: other, status: 'APPROVED', supplier: id, currency: 'INR', billNumber: 'B' };
  const ap = { _id: id, supplier: id, currency: 'INR', purchaseBill: bill, status: 'OPEN', originalAmountMinor: 200, outstandingAmountMinor: 200, paidAmountMinor: 0, auditTrail: [], save: async () => {} };
  t.mock.method(AccountsPayable, 'find', () => ({ populate: () => ({ session: async () => [ap] }) }));
  t.mock.method(PurchaseBill, 'updateOne', async (query) => { filter = query; return { matchedCount: 0 }; });
  await assert.rejects(() => supplierService.create({ supplier: String(id), paymentMethod: 'CASH', idempotencyKey: 'one', totalAmount: 2, allocations: [{ accountsPayable: String(id), amount: 2 }] }, id), /changed during payment/);
  assert.equal(savedPayment, false); assert.equal(filter.status, 'APPROVED'); assert.equal(filter.currency, 'INR');
  // The mocked session does not implement rollback; real MongoDB rollback is untested.
});

test('reversal rejects a payable linked to a different bill before payable save', async (t) => {
  const session = { withTransaction: async (fn) => fn(), endSession: async () => {} }; let saved = false;
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(SupplierPayment, 'findById', () => ({ session: async () => ({ _id: id, status: 'RECORDED', supplier: id, currency: 'INR', allocations: [{ accountsPayable: id, purchaseBill: other, amountMinor: 100 }] }) }));
  t.mock.method(AccountsPayable, 'updateOne', async () => ({ matchedCount: 1 }));
  t.mock.method(AccountsPayable, 'find', () => ({ session: async () => [{ _id: id, purchaseBill: id, supplier: id, currency: 'INR', paidAmountMinor: 100, save: async () => { saved = true; } }] }));
  await assert.rejects(() => supplierService.reverse(String(id), id, 'reason'), /cannot restore payable safely/);
  assert.equal(saved, false);
});

test('reversal aborts before marking payment reversed when bill update no longer matches', async (t) => {
  const session = { withTransaction: async (fn) => fn(), endSession: async () => {} }; let saved = false;
  t.mock.method(mongoose, 'startSession', async () => session);
  const payment = { _id: id, status: 'RECORDED', supplier: id, currency: 'INR', allocations: [{ accountsPayable: id, purchaseBill: other, amountMinor: 100 }], save: async () => { saved = true; }, auditTrail: [] };
  t.mock.method(SupplierPayment, 'findById', () => ({ session: async () => payment }));
  t.mock.method(AccountsPayable, 'updateOne', async () => ({ matchedCount: 1 }));
  t.mock.method(AccountsPayable, 'find', () => ({ session: async () => [{ _id: id, purchaseBill: other, supplier: id, currency: 'INR', originalAmountMinor: 200, outstandingAmountMinor: 100, paidAmountMinor: 100, auditTrail: [], save: async () => {} }] }));
  t.mock.method(PurchaseBill, 'updateOne', async () => ({ matchedCount: 0 }));
  await assert.rejects(() => supplierService.reverse(String(id), id, 'reason'), /changed during payment reversal/);
  assert.equal(saved, false); assert.equal(payment.status, 'RECORDED');
  // Stubbed transaction callback cannot prove rollback of prior writes.
});

test('finance search treats metacharacters literally and keeps count filters aligned', async (t) => {
  let billSearch; let paymentSearch; let payableSearch; let countFilter;
  const q = () => { const x = {}; for (const method of ['populate', 'sort', 'skip', 'limit']) x[method] = () => x; x.then = (resolve, reject) => Promise.resolve([]).then(resolve, reject); return x; };
  t.mock.method(PurchaseBill, 'find', (filter) => { billSearch = filter; return { ...q(), distinct: async () => [] }; });
  t.mock.method(PurchaseBill, 'countDocuments', async (filter) => { countFilter = filter; return 0; });
  t.mock.method(SupplierPayment, 'find', (filter) => { paymentSearch = filter; return q(); });
  t.mock.method(SupplierPayment, 'countDocuments', async () => 0);
  t.mock.method(AccountsPayable, 'find', (filter) => { payableSearch = filter; return q(); });
  t.mock.method(AccountsPayable, 'countDocuments', async () => 0);
  const res = response(); await billController.list({ query: { search: '.*' } }, res);
  assert.equal(res.state.status, 200); assert.equal(billSearch.$or[0].billNumber.$regex, '\\.\\*'); assert.equal(countFilter, billSearch);
  await supplierService.list({ search: '.*' }); assert.equal(paymentSearch.$or[0].paymentNumber.$regex, '\\.\\*');
  await payableService.list({ search: '.*' }); assert.equal(billSearch.$or[0].billNumber.$regex, '\\.\\*'); assert.deepEqual(payableSearch.purchaseBill, { $in: [] });
});

test('payment order rejects malformed invoice IDs and an existing successful payment before gateway work', async (t) => {
  let invoiceReads = 0; let paymentReads = 0;
  const session = { withTransaction: async (fn) => fn(), endSession: async () => {} };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(Invoice, 'findById', () => ({ session: async (s) => { assert.equal(s, session); invoiceReads++; return { _id: id, invoiceNumber: 'I', currency: 'INR', paymentStatus: 'Unpaid', amountPaid: 0, balanceDue: 100, grandTotal: 100, __v: 0 }; } }));
  t.mock.method(Payment, 'exists', () => ({ session: async (s) => { assert.equal(s, session); paymentReads++; return true; } }));
  const invalid = response(); await paymentController.createRazorpayOrder({ body: { invoiceId: 123 }, user: actor('Admin') }, invalid);
  assert.equal(invalid.state.status, 400); assert.equal(invoiceReads, 0);
  const duplicate = response(); await paymentController.createRazorpayOrder({ body: { invoiceId: String(id) }, user: actor('Admin') }, duplicate);
  assert.equal(duplicate.state.status, 409); assert.equal(paymentReads, 1);
});

test('subscription renewal rejects missing, unrelated and unpaid previous invoice references in transaction callback', async (t) => {
  const session = { withTransaction: async (fn) => fn(), endSession: async () => {} }; let previous = null; let creates = 0;
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(Subscription, 'findById', () => ({ session: async () => ({ _id: id, nextRenewalInvoice: other }) }));
  t.mock.method(SubscriptionPlan, 'findOne', () => ({ session: async () => ({ _id: id, isActive: true }) }));
  t.mock.method(Invoice, 'findById', () => ({ session: async (value) => { assert.equal(value, session); return previous; } }));
  t.mock.method(Invoice, 'create', async () => { creates++; });
  const req = { user: actor('Admin'), params: { id: String(id) }, body: { planId: String(id) } };
  const missing = response(); await subscriptionController.renew(req, missing); assert.equal(missing.state.status, 409);
  previous = { invoiceType: 'SubscriptionRenewal', subscription: other, paymentStatus: 'Unpaid' };
  const foreign = response(); await subscriptionController.renew(req, foreign); assert.equal(foreign.state.status, 409);
  previous = { invoiceType: 'SubscriptionRenewal', subscription: id, paymentStatus: 'Unpaid' };
  const unpaid = response(); await subscriptionController.renew(req, unpaid); assert.equal(unpaid.state.status, 409);
  assert.equal(creates, 0);
});
require('./helpers/mockEmptyPermissionConfiguration');
