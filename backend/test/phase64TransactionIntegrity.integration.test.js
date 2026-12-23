// Destructive synthetic-data test: requires the exact isolated Phase 6.4 server.
// It never reads .env or uses application connection settings. Auto index and
// auto collection creation are disabled; no schema/index migration is run.
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const Category = require('../models/Category');
const Unit = require('../models/Unit');
const RawMaterial = require('../models/RawMaterial');
const Warehouse = require('../models/Warehouse');
const Vendor = require('../models/Vendor');
const PurchaseOrder = require('../models/PurchaseOrder');
const PurchaseBill = require('../models/PurchaseBill');
const AccountsPayable = require('../models/AccountsPayable');
const SupplierPayment = require('../models/SupplierPayment');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const Subscription = require('../models/Subscription');
const SubscriptionPlan = require('../models/SubscriptionPlan');
const WebhookEvent = require('../models/RazorpayWebhookEvent');
const billService = require('../services/purchaseBillService');
const grnService = require('../services/grnService');
const supplierService = require('../services/supplierPaymentService');
const { finalizeSuccessfulPayment } = require('../services/paymentReconciliationService');
const { renew } = require('../controllers/subscriptionController');
const { razorpayWebhook } = require('../controllers/razorpayWebhookController');

const EXPECTED_URI = 'mongodb://127.0.0.1:39279/codex-phase64-disposable-test?replicaSet=codexPhase64Test';
const EXPECTED_DIR = path.resolve(__dirname, '../../.tmp-phase64-repl-39279').toLowerCase();
const uri = process.env.PHASE64_TEST_URI;
const pid = Number(process.env.PHASE64_TEST_MONGOD_PID);
const response = () => { const result = { statusCode: 200 }; return { result, status(code) { result.statusCode = code; return this; }, json(body) { result.body = body; return this; } }; };
const validateTarget = (candidate, candidatePid) => {
  if (candidate !== EXPECTED_URI || !Number.isSafeInteger(candidatePid) || candidatePid <= 0) throw new Error('Refusing: exact disposable test URI and process ID are required');
  const parsed = new URL(candidate);
  if (parsed.protocol !== 'mongodb:' || parsed.host !== '127.0.0.1:39279' || parsed.pathname !== '/codex-phase64-disposable-test' || parsed.searchParams.get('replicaSet') !== 'codexPhase64Test') throw new Error('Refusing non-test target');
};
const barrier = (size) => {
  let arrivals = 0; let release; let timer;
  const gate = new Promise((resolve, reject) => { release = resolve; timer = setTimeout(() => reject(new Error('Concurrency barrier timed out')), 10000); });
  return { wait: async () => { arrivals++; if (arrivals === size) { clearTimeout(timer); release(); } if (arrivals <= size) await gate; }, arrivals: () => arrivals };
};

test('target validator rejects missing, production, development and unexpected endpoints without connecting', () => {
  for (const candidate of [undefined, '', 'mongodb://127.0.0.1:39279/production?replicaSet=codexPhase64Test', 'mongodb://127.0.0.1:39279/development?replicaSet=codexPhase64Test', 'mongodb://localhost:39279/codex-phase64-disposable-test?replicaSet=codexPhase64Test', 'mongodb://127.0.0.1:27017/codex-phase64-disposable-test?replicaSet=codexPhase64Test', `${EXPECTED_URI}&x=1`]) assert.throws(() => validateTarget(candidate, 1), /Refusing/);
  assert.throws(() => validateTarget(EXPECTED_URI, 0), /Refusing/); assert.doesNotThrow(() => validateTarget(EXPECTED_URI, 1));
});

test('isolated Phase 6.4 replica-set validation', async (t) => {
  validateTarget(uri, pid);
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 8000 });
  let verified = false;
  t.after(async () => { try { if (verified && mongoose.connection.name === 'codex-phase64-disposable-test') await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); } });
  const admin = mongoose.connection.db.admin();
  const status = await admin.serverStatus(); const opts = (await admin.command({ getCmdLineOpts: 1 })).parsed; const hello = await admin.command({ hello: 1 });
  if (status.pid !== pid || opts.replication?.replSet !== 'codexPhase64Test' || path.resolve(opts.storage?.dbPath || '').toLowerCase() !== EXPECTED_DIR || hello.setName !== 'codexPhase64Test' || !hello.isWritablePrimary || mongoose.connection.name !== 'codex-phase64-disposable-test') throw new Error('Refusing: replica-set process identity or health mismatch');
  assert.equal((await mongoose.connection.db.listCollections({}, { nameOnly: true }).toArray()).length, 0, 'test DB must be empty');
  verified = true;

  const maker = new mongoose.Types.ObjectId(), submitter = new mongoose.Types.ObjectId(), checker = new mongoose.Types.ObjectId();
  const category = await Category.create({ name: 'phase64-category' });
  const unit = await Unit.create({ name: 'phase64-unit', shortName: 'P64' });
  const material = await RawMaterial.create({ materialCode: 'P64-RM', materialName: 'Synthetic', category: category._id, unit: unit._id });
  const warehouse = await Warehouse.create({ warehouseCode: 'P64-WH', warehouseName: 'Synthetic', location: 'test' });
  const vendor = await Vendor.create({ vendorCode: 'P64-V', vendorName: 'Synthetic vendor' });
  let serial = 0;
  const billFixture = async () => {
    const n = ++serial;
    const po = await PurchaseOrder.create({ poNumber: `P64-PO-${n}`, vendorId: vendor._id, warehouseId: warehouse._id, status: 'APPROVED', createdBy: maker, items: [{ itemType: 'RawMaterial', item: material._id, quantity: 2, unitPrice: 10 }] });
    const grn = await grnService.prepareDraft({ purchaseOrder: po._id, warehouse: warehouse._id, items: [{ poLineId: po.items[0]._id, quantityReceived: 2 }] }, maker);
    await grnService.post(grn._id, maker);
    const bill = await billService.createDraft({ purchaseOrder: po._id, supplier: vendor._id, supplierInvoiceNumber: `P64-INV-${n}`, invoiceDate: new Date(), lines: [{ poLineId: po.items[0]._id, quantity: 2, unitPrice: 10 }] }, maker);
    return { po, grn, bill };
  };
  const invoiceFixture = async () => {
    const n = ++serial;
    const invoice = await Invoice.create({ invoiceNumber: `P64-CUSTOMER-${n}`, invoiceDate: new Date(), salesOrderNo: `P64-SO-${n}`, customerName: 'Synthetic', gstin: 'TEST', billingAddress: 'test', shippingAddress: 'test', paymentTerms: 'test', dueDate: new Date(Date.now() + 86400000), items: [{ productCode: 'T', productName: 'Test', quantity: 1, unit: 'EA', rate: 100, discount: 0, gstPercent: 0, taxableAmount: 100, gstAmount: 0, amount: 100 }], subtotal: 100, cgst: 0, sgst: 0, igst: 0, freightCharges: 0, grandTotal: 100, amountPaid: 0, balanceDue: 100, paymentStatus: 'Unpaid', currency: 'INR', createdBy: maker });
    const payment = await Payment.create({ invoice: invoice._id, invoiceNumber: invoice.invoiceNumber, customerName: invoice.customerName, amount: 100, amountPaise: 10000, currency: 'INR', receipt: `p64-receipt-${n}`, razorpayOrderId: `p64-order-${n}`, status: 'Created', createdBy: maker });
    return { invoice, payment };
  };

  await t.test('draft creation rejects a PO cancelled after validation begins', async (st) => {
    const po = await PurchaseOrder.create({ poNumber: `P64-RACE-${++serial}`, vendorId: vendor._id, warehouseId: warehouse._id, status: 'APPROVED', createdBy: maker, items: [{ itemType: 'RawMaterial', item: material._id, quantity: 1, unitPrice: 10 }] });
    let reached; const arrived = new Promise((resolve) => { reached = resolve; }); let release; const gate = new Promise((resolve) => { release = resolve; });
    const original = Vendor.exists; let first = true;
    Vendor.exists = function (...args) {
      const query = original.apply(this, args); const withSession = query.session;
      query.session = function (session) { return withSession.call(this, session).exec().then(async (result) => { if (first) { first = false; reached(); await gate; } return result; }); };
      return query;
    };
    let pending; let cancel; let cancelledEarly;
    try {
      pending = billService.createDraft({ purchaseOrder: po._id, supplier: vendor._id, supplierInvoiceNumber: 'P64-RACE-DRAFT', invoiceDate: new Date(), lines: [{ poLineId: po.items[0]._id, quantity: 1, unitPrice: 10 }] }, maker);
      await arrived;
      cancel = PurchaseOrder.updateOne({ _id: po._id }, { $set: { status: 'CANCELLED' } }).exec();
      cancelledEarly = await Promise.race([cancel.then(() => true, () => false), new Promise((resolve) => setTimeout(() => resolve(false), 250))]);
    } finally { release(); }
    let outcome; let cancellation;
    try { [outcome, cancellation] = await Promise.allSettled([pending, cancel]); } finally { Vendor.exists = original; }
    st.diagnostic(`draft started first; cancellation completed before release=${cancelledEarly}; draft=${outcome.status}; cancellation=${cancellation.status}${cancellation.status === 'rejected' ? ` (${cancellation.reason?.codeName || cancellation.reason?.name})` : ''}`);
    if (cancelledEarly) {
      assert.equal(outcome.status, 'rejected', 'a draft must not commit after a cancellation committed before validation finished');
      assert.equal(await PurchaseBill.countDocuments({ supplierInvoiceNumber: 'P64-RACE-DRAFT' }), 0);
    } else {
      assert.ok(['fulfilled', 'rejected'].includes(outcome.status));
    }
    const finalPO = await PurchaseOrder.findById(po._id);
    if (cancellation.status === 'fulfilled') assert.equal(finalPO.status, 'CANCELLED');
    else { assert.match(String(cancellation.reason), /write.?conflict/i); assert.equal(finalPO.status, 'APPROVED'); }
  });

  await t.test('invalid draft rolls back real PO and vendor guard writes', async (st) => {
    const po = await PurchaseOrder.create({ poNumber: `P64-INVALID-${++serial}`, vendorId: vendor._id, status: 'APPROVED', createdBy: maker, items: [{ itemType: 'RawMaterial', item: material._id, quantity: 1, unitPrice: 10 }] });
    const beforePO = await PurchaseOrder.findById(po._id).select('+billingVersion').lean();
    const beforeVendor = await Vendor.findById(vendor._id).lean();
    await assert.rejects(() => billService.createDraft({ purchaseOrder: po._id, supplier: vendor._id, supplierInvoiceNumber: 'P64-INVALID-LINE', invoiceDate: new Date(), lines: [{ poLineId: new mongoose.Types.ObjectId(), quantity: 1, unitPrice: 10 }] }, maker), /does not belong/);
    const afterPO = await PurchaseOrder.findById(po._id).select('+billingVersion').lean(); const afterVendor = await Vendor.findById(vendor._id).lean();
    assert.equal(afterPO.billingVersion, beforePO.billingVersion); assert.equal(afterVendor.__v, beforeVendor.__v);
    st.diagnostic(`PO billingVersion ${beforePO.billingVersion} -> ${afterPO.billingVersion}; vendor version ${beforeVendor.__v} -> ${afterVendor.__v}; created Bills=0`);
    assert.equal(await PurchaseBill.countDocuments({ supplierInvoiceNumber: 'P64-INVALID-LINE' }), 0);
  });

  await t.test('vendor deletion during draft validation aborts and rolls back PO guard', async () => {
    const raceVendor = await Vendor.create({ vendorCode: 'P64-V-DELETE', vendorName: 'Synthetic deletion' });
    const po = await PurchaseOrder.create({ poNumber: `P64-VRACE-${++serial}`, vendorId: raceVendor._id, status: 'APPROVED', createdBy: maker, items: [{ itemType: 'RawMaterial', item: material._id, quantity: 1, unitPrice: 10 }] });
    const before = await PurchaseOrder.findById(po._id).select('+billingVersion').lean();
    let reached; const arrived = new Promise((resolve) => { reached = resolve; }); let release; const gate = new Promise((resolve) => { release = resolve; });
    const original = Vendor.exists; let first = true;
    Vendor.exists = function (...args) { const q = original.apply(this, args); const withSession = q.session; q.session = function (session) { return withSession.call(this, session).exec().then(async (value) => { if (first) { first = false; reached(); await gate; } return value; }); }; return q; };
    let pending;
    try {
      pending = billService.createDraft({ purchaseOrder: po._id, supplier: raceVendor._id, supplierInvoiceNumber: 'P64-VENDOR-RACE', invoiceDate: new Date(), lines: [{ poLineId: po.items[0]._id, quantity: 1, unitPrice: 10 }] }, maker);
      await arrived; await Vendor.deleteOne({ _id: raceVendor._id });
    } finally { release(); }
    try { await assert.rejects(pending, /Supplier not found|write conflict/i); } finally { Vendor.exists = original; }
    assert.equal(await PurchaseBill.countDocuments({ supplierInvoiceNumber: 'P64-VENDOR-RACE' }), 0);
    assert.equal((await PurchaseOrder.findById(po._id).select('+billingVersion')).billingVersion, before.billingVersion);
  });

  await t.test('bill maker-checker and failed payable creation roll back persisted PO and bill', async () => {
    const { po, bill } = await billFixture();
    await billService.submit(bill._id, submitter);
    await assert.rejects(() => billService.approve(bill._id, maker), /cannot approve/);
    await assert.rejects(() => billService.approve(bill._id, submitter), /cannot approve/);
    const beforeBill = await PurchaseBill.findById(bill._id).lean(); const beforePO = await PurchaseOrder.findById(po._id).select('+billingVersion').lean();
    const original = AccountsPayable.create; AccountsPayable.create = async () => { throw new Error('phase64 forced payable failure'); };
    try { await assert.rejects(() => billService.approve(bill._id, checker), /forced payable failure/); } finally { AccountsPayable.create = original; }
    const afterBill = await PurchaseBill.findById(bill._id).lean(); const afterPO = await PurchaseOrder.findById(po._id).select('+billingVersion').lean();
    assert.equal(afterBill.status, beforeBill.status); assert.equal(afterPO.billingVersion, beforePO.billingVersion);
    assert.equal(await AccountsPayable.countDocuments({ purchaseBill: bill._id }), 0);
    await billService.approve(bill._id, checker);
    assert.equal((await PurchaseBill.findById(bill._id)).status, 'APPROVED');
    assert.equal(await AccountsPayable.countDocuments({ purchaseBill: bill._id }), 1);
  });

  await t.test('draft update overlaps submission without losing the updated draft', async () => {
    const { bill } = await billFixture(); let reached; const arrived = new Promise((resolve) => { reached = resolve; }); let release; const gate = new Promise((resolve) => { release = resolve; });
    const original = Vendor.exists; let first = true;
    Vendor.exists = function (...args) { const q = original.apply(this, args); const withSession = q.session; q.session = function (session) { return withSession.call(this, session).exec().then(async (value) => { if (first) { first = false; reached(); await gate; } return value; }); }; return q; };
    let update; let submit; let early;
    try {
      update = billService.updateDraft(bill._id, { notes: 'phase64 updated' }, maker);
      await arrived; submit = billService.submit(bill._id, submitter);
      early = await Promise.race([submit.then(() => 'committed', () => 'failed'), new Promise((resolve) => setTimeout(() => resolve('waiting'), 250))]);
    } finally { release(); }
    let results;
    try { results = await Promise.allSettled([update, submit]); } finally { Vendor.exists = original; }
    assert.notEqual(early, 'committed', 'submission cannot commit while draft update holds the PO guard');
    assert.equal(results[0].status, 'fulfilled');
    const current = await PurchaseBill.findById(bill._id);
    assert.equal(current.notes, 'phase64 updated');
    if (results[1].status === 'fulfilled') assert.equal(current.status, 'SUBMITTED');
    else { assert.match(String(results[1].reason), /conflict|transaction/i); assert.equal(current.status, 'DRAFT'); }
  });

  await t.test('supplier allocation and reversal failures roll back actual persisted balances', async (st) => {
    const { bill } = await billFixture(); await billService.submit(bill._id, submitter); await billService.approve(bill._id, checker);
    const ap = await AccountsPayable.findOne({ purchaseBill: bill._id }); const before = await AccountsPayable.findById(ap._id).select('+paymentVersion').lean();
    const input = { supplier: vendor._id, paymentMethod: 'CASH', idempotencyKey: 'p64-rollback', totalAmount: 20, allocations: [{ accountsPayable: ap._id, amount: 20 }] };
    const original = PurchaseBill.updateOne; PurchaseBill.updateOne = async () => ({ matchedCount: 0 });
    try { await assert.rejects(() => supplierService.create(input, maker), /changed during payment/); } finally { PurchaseBill.updateOne = original; }
    let after = await AccountsPayable.findById(ap._id).select('+paymentVersion').lean();
    assert.equal(after.paidAmountMinor, before.paidAmountMinor); assert.equal(after.outstandingAmountMinor, before.outstandingAmountMinor); assert.equal(after.paymentVersion, before.paymentVersion);
    assert.equal(await SupplierPayment.countDocuments({ idempotencyKey: input.idempotencyKey }), 0);
    const payment = (await supplierService.create(input, maker)).payment;
    const paid = await AccountsPayable.findById(ap._id).select('+paymentVersion').lean(); assert.equal(paid.outstandingAmountMinor, 0);
    PurchaseBill.updateOne = async () => ({ matchedCount: 0 });
    try { await assert.rejects(() => supplierService.reverse(payment._id, maker, 'synthetic'), /changed during payment reversal/); } finally { PurchaseBill.updateOne = original; }
    after = await AccountsPayable.findById(ap._id).select('+paymentVersion').lean();
    assert.equal(after.paidAmountMinor, paid.paidAmountMinor); assert.equal(after.outstandingAmountMinor, paid.outstandingAmountMinor); assert.equal(after.paymentVersion, paid.paymentVersion);
    assert.equal((await SupplierPayment.findById(payment._id)).status, 'RECORDED');
    assert.equal((await supplierService.reverse(payment._id, maker, 'synthetic')).alreadyReversed, false);
    assert.equal((await supplierService.reverse(payment._id, maker, 'synthetic')).alreadyReversed, true);
    assert.equal((await AccountsPayable.findById(ap._id)).outstandingAmountMinor, before.outstandingAmountMinor);
    st.diagnostic(`failed allocation outstanding ${before.outstandingAmountMinor} -> ${before.outstandingAmountMinor}; failed reversal retained paid outstanding ${paid.outstandingAmountMinor}; successful reversal restored ${before.outstandingAmountMinor} minor units`);
  });

  await t.test('overlapping supplier payments cannot both settle the same payable', async (st) => {
    for (let i = 0; i < 3; i++) {
      const { bill } = await billFixture(); await billService.submit(bill._id, submitter); await billService.approve(bill._id, checker);
      const ap = await AccountsPayable.findOne({ purchaseBill: bill._id }); const sync = barrier(2); const original = AccountsPayable.updateOne;
      AccountsPayable.updateOne = async function (...args) { if (args[1]?.$inc?.paymentVersion) await sync.wait(); return original.apply(this, args); };
      const input = (suffix) => ({ supplier: vendor._id, paymentMethod: 'CASH', idempotencyKey: `p64-concurrent-${i}-${suffix}`, totalAmount: 20, allocations: [{ accountsPayable: ap._id, amount: 20 }] });
      let results;
      try { results = await Promise.allSettled([supplierService.create(input('a'), maker), supplierService.create(input('b'), maker)]); } finally { AccountsPayable.updateOne = original; }
      assert.ok(sync.arrivals() >= 2); assert.equal(results.filter((entry) => entry.status === 'fulfilled').length, 1);
      st.diagnostic(`iteration ${i + 1}: both reached pre-lock barrier; A=${results[0].status}, B=${results[1].status}; lock arrivals=${sync.arrivals()}`);
      const current = await AccountsPayable.findById(ap._id); assert.equal(current.paidAmountMinor, 2000); assert.equal(current.outstandingAmountMinor, 0);
      assert.equal(await SupplierPayment.countDocuments({ 'allocations.accountsPayable': ap._id }), 1);
    }
  });

  await t.test('payment finalization validates amount and currency and replays idempotently', async () => {
    const { invoice, payment } = await invoiceFixture();
    for (const invalid of [{ amountPaise: 9999, currency: 'INR' }, { amountPaise: 10000, currency: 'USD' }]) {
      await assert.rejects(() => finalizeSuccessfulPayment({ orderId: payment.razorpayOrderId, paymentId: 'p64-pay-a', ...invalid }), /does not match/);
      const current = await Invoice.findById(invoice._id); assert.equal(current.paymentStatus, 'Unpaid'); assert.equal(current.balanceDue, 100);
      assert.equal((await Payment.findById(payment._id)).status, 'Created');
    }
    const paid = await finalizeSuccessfulPayment({ orderId: payment.razorpayOrderId, paymentId: 'p64-pay-a', amountPaise: 10000, currency: 'INR' }); assert.equal(paid.idempotent, false);
    assert.equal((await finalizeSuccessfulPayment({ orderId: payment.razorpayOrderId, paymentId: 'p64-pay-a', amountPaise: 10000, currency: 'INR' })).idempotent, true);
    const current = await Invoice.findById(invoice._id); assert.equal(current.paymentStatus, 'Paid'); assert.equal(current.balanceDue, 0); assert.equal(current.amountPaid, 100); assert.equal(current.paymentReferences.length, 1);
  });

  await t.test('reservation prevents invoice edit while fake gateway order is pending', async (st) => {
    const { invoice, payment } = await invoiceFixture(); await Payment.deleteOne({ _id: payment._id });
    let reached; const arrived = new Promise((resolve) => { reached = resolve; }); let release; const gate = new Promise((resolve) => { release = resolve; });
    const clientPath = require.resolve('../services/razorpayClient'); const controllerPath = require.resolve('../controllers/paymentController');
    assert.equal(require.cache[controllerPath], undefined, 'fake gateway must be installed before loading controller');
    const exports = require.cache[clientPath].exports; const original = exports.getRazorpayClient; let calls = 0;
    exports.getRazorpayClient = () => ({ orders: { create: async (input) => { calls++; reached(); await gate; return { id: `p64-fake-order-${serial}`, ...input }; } } });
    const paymentController = require('../controllers/paymentController'); const invoiceController = require('../controllers/invoiceController');
    const orderRes = response(); let pending;
    try {
      pending = paymentController.createRazorpayOrder({ body: { invoiceId: String(invoice._id) }, user: { _id: maker } }, orderRes);
      await arrived;
      const body = invoice.toObject(); body.items[0].rate = 150;
      const updateRes = response(); await invoiceController.updateInvoice({ params: { id: String(invoice._id) }, body, user: { _id: maker } }, updateRes);
      assert.equal(updateRes.result.statusCode, 409);
    } finally { release(); }
    try { await pending; } finally { exports.getRazorpayClient = original; delete require.cache[controllerPath]; }
    assert.equal(calls, 1); assert.equal(orderRes.result.statusCode, 201);
    const currentInvoice = await Invoice.findById(invoice._id); const currentPayment = await Payment.findOne({ invoice: invoice._id });
    assert.equal(currentInvoice.balanceDue, 100); assert.equal(currentPayment.amount, 100);
    st.diagnostic('reservation committed before fake order; edit returned 409; order returned 201; both persisted amounts=100');
    await finalizeSuccessfulPayment({ orderId: currentPayment.razorpayOrderId, paymentId: 'p64-stale-order', amountPaise: 10000, currency: 'INR' });
    assert.equal((await Invoice.findById(invoice._id)).paymentStatus, 'Paid');
  });

  await t.test('reservation prevents invoice deletion while fake gateway order is pending', async (st) => {
    const { invoice, payment } = await invoiceFixture(); await Payment.deleteOne({ _id: payment._id });
    let reached; const arrived = new Promise((resolve) => { reached = resolve; }); let release; const gate = new Promise((resolve) => { release = resolve; });
    const clientPath = require.resolve('../services/razorpayClient'); const controllerPath = require.resolve('../controllers/paymentController');
    assert.equal(require.cache[controllerPath], undefined);
    const exports = require.cache[clientPath].exports; const original = exports.getRazorpayClient; let calls = 0;
    exports.getRazorpayClient = () => ({ orders: { create: async (input) => { calls++; reached(); await gate; return { id: `p64-delete-order-${serial}`, ...input }; } } });
    const paymentController = require('../controllers/paymentController'); const invoiceController = require('../controllers/invoiceController');
    const orderRes = response(); let pending;
    try {
      pending = paymentController.createRazorpayOrder({ body: { invoiceId: String(invoice._id) }, user: { _id: maker } }, orderRes);
      await arrived;
      const deleteRes = response(); await invoiceController.deleteInvoice({ params: { id: String(invoice._id) }, user: { _id: maker } }, deleteRes);
      assert.equal(deleteRes.result.statusCode, 409);
    } finally { release(); }
    try { await pending; } finally { exports.getRazorpayClient = original; delete require.cache[controllerPath]; }
    assert.equal(calls, 1); assert.equal(orderRes.result.statusCode, 201);
    assert.ok(await Invoice.findById(invoice._id));
    const linked = await Payment.findOne({ invoice: invoice._id }); assert.ok(linked);
    st.diagnostic('reservation committed before fake order; deletion returned 409; order returned 201; both linked records exist');
    await finalizeSuccessfulPayment({ orderId: linked.razorpayOrderId, paymentId: 'p64-deleted-invoice', amountPaise: 10000, currency: 'INR' });
    assert.equal((await Payment.findById(linked._id)).status, 'Paid');
  });

  await t.test('two renewals overlap at real subscription reads; only one invoice commits', async (st) => {
    const plan = await SubscriptionPlan.create({ name: 'phase64', code: 'P64PLAN', durationMonths: 12, amount: 100, createdBy: maker });
    for (let i = 0; i < 3; i++) {
      const sub = await Subscription.create({ customerName: 'Synthetic', customerEmail: `p64-${i}@example.test`, plan: plan._id, planName: plan.name, durationMonths: 12, status: 'Active', createdBy: maker });
      const sync = barrier(2); const original = Subscription.findById;
      Subscription.findById = function (...args) {
        const query = original.apply(this, args); const withSession = query.session;
        query.session = function (session) { return withSession.call(this, session).exec().then(async (value) => { await sync.wait(); return value; }); };
        return query;
      };
      const request = () => ({ user: { _id: maker }, params: { id: String(sub._id) }, body: { planId: String(plan._id), billingAddress: 'test' } });
      const a = response(), b = response();
      try { await Promise.all([renew(request(), a), renew(request(), b)]); } finally { Subscription.findById = original; }
      assert.ok(sync.arrivals() >= 2); assert.deepEqual([a.result.statusCode, b.result.statusCode].sort(), [201, 409]);
      st.diagnostic(`iteration ${i + 1}: both reached post-read barrier; A=${a.result.statusCode}, B=${b.result.statusCode}; read arrivals=${sync.arrivals()}`);
      const current = await Subscription.findById(sub._id); const invoices = await Invoice.find({ subscription: sub._id, invoiceType: 'SubscriptionRenewal' });
      assert.equal(invoices.length, 1); assert.equal(String(current.nextRenewalInvoice), String(invoices[0]._id));
    }
  });

  await t.test('failed renewal invoice creation leaves no pointer or invoice and retry succeeds', async () => {
    const plan = await SubscriptionPlan.create({ name: 'phase64 retry', code: 'P64RETRY', durationMonths: 6, amount: 100, createdBy: maker });
    const sub = await Subscription.create({ customerName: 'Synthetic', customerEmail: 'p64-retry@example.test', plan: plan._id, planName: plan.name, durationMonths: 6, status: 'Active', createdBy: maker });
    const request = { user: { _id: maker }, params: { id: String(sub._id) }, body: { planId: String(plan._id), billingAddress: 'test' } };
    const original = Invoice.create; Invoice.create = async () => { throw new Error('forced invoice creation failure'); };
    const failed = response(); try { await renew(request, failed); } finally { Invoice.create = original; }
    assert.equal(failed.result.statusCode, 500); assert.equal((await Subscription.findById(sub._id)).nextRenewalInvoice, null);
    assert.equal(await Invoice.countDocuments({ subscription: sub._id }), 0);
    const retry = response(); await renew(request, retry); assert.equal(retry.result.statusCode, 201);
    const current = await Subscription.findById(sub._id); const invoices = await Invoice.find({ subscription: sub._id });
    assert.equal(invoices.length, 1); assert.equal(String(current.nextRenewalInvoice), String(invoices[0]._id));
  });

  await t.test('renewal refuses missing and cross-subscription invoice references', async () => {
    const plan = await SubscriptionPlan.create({ name: 'phase64 reference', code: 'P64REF', durationMonths: 6, amount: 100, createdBy: maker });
    const sub = await Subscription.create({ customerName: 'Synthetic', customerEmail: 'p64-ref@example.test', plan: plan._id, planName: plan.name, durationMonths: 6, status: 'Active', createdBy: maker });
    const request = { user: { _id: maker }, params: { id: String(sub._id) }, body: { planId: String(plan._id), billingAddress: 'test' } };
    const missing = new mongoose.Types.ObjectId(); await Subscription.updateOne({ _id: sub._id }, { $set: { nextRenewalInvoice: missing } });
    const missingResponse = response(); await renew(request, missingResponse); assert.equal(missingResponse.result.statusCode, 409);
    assert.equal(String((await Subscription.findById(sub._id)).nextRenewalInvoice), String(missing));
    const { invoice } = await invoiceFixture(); invoice.invoiceType = 'SubscriptionRenewal'; invoice.subscription = new mongoose.Types.ObjectId(); await invoice.save();
    await Subscription.updateOne({ _id: sub._id }, { $set: { nextRenewalInvoice: invoice._id } });
    const foreign = response(); await renew(request, foreign); assert.equal(foreign.result.statusCode, 409);
    assert.equal(String((await Subscription.findById(sub._id)).nextRenewalInvoice), String(invoice._id));
    assert.equal(await Invoice.countDocuments({ subscription: sub._id }), 0);
  });

  await t.test('local signed webhook validates signature and finalizes a synthetic payment', async (st) => {
    const original = process.env.RAZORPAY_WEBHOOK_SECRET; process.env.RAZORPAY_WEBHOOK_SECRET = 'phase64-synthetic-secret';
    const app = express(); app.post('/webhook', express.raw({ type: 'application/json' }), razorpayWebhook);
    const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    st.after(async () => { await new Promise((resolve) => server.close(resolve)); if (original === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET; else process.env.RAZORPAY_WEBHOOK_SECRET = original; });
    const { invoice, payment } = await invoiceFixture();
    const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'p64-webhook-payment', order_id: payment.razorpayOrderId, amount: 10000, currency: 'INR', status: 'captured', captured: true } } } });
    const send = (signature) => fetch(`http://127.0.0.1:${server.address().port}/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-signature': signature, 'x-razorpay-event-id': 'p64-signed-event' }, body });
    assert.equal((await send('0'.repeat(64))).status, 401); assert.equal(await WebhookEvent.countDocuments({ eventId: 'p64-signed-event' }), 0);
    const signature = crypto.createHmac('sha256', 'phase64-synthetic-secret').update(body).digest('hex');
    const result = await send(signature); assert.equal(result.status, 200); assert.equal((await result.json()).status, 'Processed');
    assert.equal((await Invoice.findById(invoice._id)).paymentStatus, 'Paid'); assert.equal((await Payment.findById(payment._id)).status, 'Paid');
    assert.equal((await WebhookEvent.findOne({ eventId: 'p64-signed-event' })).status, 'Processed');
  });

  await t.test('test collections have no automatically created secondary indexes', async () => {
    assert.deepEqual((await Payment.collection.indexes()).map((index) => index.name), ['_id_']);
    assert.deepEqual((await WebhookEvent.collection.indexes()).map((index) => index.name), ['_id_']);
  });

  await t.test('reservation timeout remains blocked and verified order can be recovered', async () => {
    const { invoice, payment } = await invoiceFixture(); await Payment.deleteOne({ _id: payment._id });
    const reservation = require('../services/paymentReservationService');
    const claimed = await reservation.reserve(invoice._id, maker);
    await reservation.markUncertain(invoice._id, claimed.reservation.attemptId);
    await assert.rejects(() => reservation.reserve(invoice._id, maker), /requires reconciliation/);
    const order = { id: 'order_phase64recovery', receipt: claimed.reservation.receipt, amount: 10000, currency: 'INR', notes: { invoiceId: String(invoice._id) } };
    await assert.rejects(() => reservation.attach(invoice._id, claimed.reservation.attemptId, { ...order, amount: 9999 }, maker), /does not match/);
    assert.equal(await Payment.countDocuments({ invoice: invoice._id }), 0);
    const attached = await reservation.attach(invoice._id, claimed.reservation.attemptId, order, maker);
    assert.equal(attached.invoice.paymentReservation.state, 'Ready');
    assert.equal((await reservation.attach(invoice._id, claimed.reservation.attemptId, order, maker)).existing, true);
    await finalizeSuccessfulPayment({ orderId: order.id, paymentId: 'p64-recovery-payment', amountPaise: 10000, currency: 'INR' });
    const paid = await Invoice.findById(invoice._id); assert.equal(paid.paymentReservation.state, 'Completed'); assert.equal(paid.balanceDue, 0);
  });

  await t.test('fractional rupee amounts are reserved, attached and replayed accurately', async () => {
    const { invoice, payment } = await invoiceFixture(); await Payment.deleteOne({ _id: payment._id });
    await Invoice.updateOne({ _id: invoice._id }, { $set: { grandTotal: 0.29, balanceDue: 0.29 } });
    const reservation = require('../services/paymentReservationService'); const claimed = await reservation.reserve(invoice._id, maker);
    assert.equal(claimed.reservation.amountPaise, 29);
    const order = { id: 'order_phase64fraction', receipt: claimed.reservation.receipt, amount: 29, currency: 'INR', notes: { invoiceId: String(invoice._id) } };
    await reservation.attach(invoice._id, claimed.reservation.attemptId, order, maker);
    assert.equal((await reservation.reserve(invoice._id, maker)).existing, true);
    await finalizeSuccessfulPayment({ orderId: order.id, paymentId: 'p64-fraction-payment', amountPaise: 29, currency: 'INR' });
    assert.equal((await Invoice.findById(invoice._id)).amountPaid, 0.29);
  });

  await t.test('gateway timeout never starts a second order; recovery verifies provider order', async () => {
    const { invoice, payment } = await invoiceFixture(); await Payment.deleteOne({ _id: payment._id });
    const clientPath = require.resolve('../services/razorpayClient'); const controllerPath = require.resolve('../controllers/paymentController');
    const exports = require.cache[clientPath].exports; const original = exports.getRazorpayClient; let calls = 0; let providerOrder; let fetchMode = 'match'; let searchMode = 'empty';
    exports.getRazorpayClient = () => ({ orders: { create: async (input) => { calls++; providerOrder = { ...input, id: 'order_phase64timeout' }; throw new Error('synthetic timeout after provider created order'); }, fetch: async () => { if (fetchMode === 'missing') throw new Error('synthetic unavailable'); if (fetchMode === 'wrong') return { ...providerOrder, id: 'order_other' }; return providerOrder; }, all: async ({ receipt, count, skip }) => { assert.equal(receipt, providerOrder.receipt); assert.equal(count, 100); if (searchMode === 'overflow') return { items: Array.from({ length: 100 }, (_, i) => ({ id: `order_extra${skip + i}`, receipt: `x${receipt}` })) }; assert.equal(skip, 0); if (searchMode === 'empty') return { items: [] }; if (searchMode === 'ambiguous') return { items: [providerOrder, { ...providerOrder, id: 'order_second' }] }; return { items: [{ ...providerOrder, receipt: `x${receipt}` }, providerOrder] }; } } });
    delete require.cache[controllerPath]; const controller = require('../controllers/paymentController');
    try {
      const first = response(); await controller.createRazorpayOrder({ body: { invoiceId: String(invoice._id) }, user: { _id: maker } }, first);
      assert.equal(first.result.statusCode, 503); assert.equal((await Invoice.findById(invoice._id)).paymentReservation.state, 'Uncertain');
      const retry = response(); await controller.createRazorpayOrder({ body: { invoiceId: String(invoice._id) }, user: { _id: maker } }, retry);
      assert.equal(retry.result.statusCode, 409); assert.equal(calls, 1); assert.equal(await Payment.countDocuments({ invoice: invoice._id }), 0);
      fetchMode = 'missing'; const missing = response(); await controller.recoverReservation({ params: { invoiceId: String(invoice._id) }, body: { orderId: providerOrder.id }, user: { _id: maker } }, missing); assert.equal(missing.result.statusCode, 503);
      fetchMode = 'wrong'; const wrong = response(); await controller.recoverReservation({ params: { invoiceId: String(invoice._id) }, body: { orderId: providerOrder.id }, user: { _id: maker } }, wrong); assert.equal(wrong.result.statusCode, 409);
      assert.equal((await Invoice.findById(invoice._id)).paymentReservation.state, 'Uncertain'); assert.equal(await Payment.countDocuments({ invoice: invoice._id }), 0);
      fetchMode = 'match'; const discovery = () => ({ params: { invoiceId: String(invoice._id) }, body: { discoverByReceipt: true }, user: { _id: maker } });
      const absent = response(); await controller.recoverReservation(discovery(), absent); assert.equal(absent.result.statusCode, 503);
      searchMode = 'ambiguous'; const ambiguous = response(); await controller.recoverReservation(discovery(), ambiguous); assert.equal(ambiguous.result.statusCode, 409);
      searchMode = 'overflow'; const overflow = response(); await controller.recoverReservation(discovery(), overflow); assert.equal(overflow.result.statusCode, 503);
      assert.equal((await Invoice.findById(invoice._id)).paymentReservation.state, 'Uncertain');
      searchMode = 'match'; const recovery = response(); await controller.recoverReservation(discovery(), recovery);
      assert.equal(recovery.result.statusCode, 200); assert.equal((await Invoice.findById(invoice._id)).paymentReservation.state, 'Ready');
      assert.equal(await Payment.countDocuments({ invoice: invoice._id }), 1);
    } finally { exports.getRazorpayClient = original; delete require.cache[controllerPath]; }
  });

  await t.test('two overlapping reservation claims permit only one active attempt', async () => {
    const { invoice, payment } = await invoiceFixture(); await Payment.deleteOne({ _id: payment._id });
    const reservation = require('../services/paymentReservationService'); const sync = barrier(2); const original = Invoice.findOneAndUpdate;
    Invoice.findOneAndUpdate = async function (...args) { if (args[1]?.$set?.paymentReservation) await sync.wait(); return original.apply(this, args); };
    let results; try { results = await Promise.allSettled([reservation.reserve(invoice._id, maker), reservation.reserve(invoice._id, maker)]); } finally { Invoice.findOneAndUpdate = original; }
    assert.ok(sync.arrivals() >= 2); assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal((await Invoice.findById(invoice._id)).paymentReservation.state, 'Creating');
    assert.equal(await Payment.countDocuments({ invoice: invoice._id }), 0);
  });

  await t.test('invoice edit or deletion that commits before reservation is observed on retry', async (st) => {
    const reservation = require('../services/paymentReservationService'); const invoiceController = require('../controllers/invoiceController');
    for (const action of ['edit', 'delete']) {
      const { invoice, payment } = await invoiceFixture(); await Payment.deleteOne({ _id: payment._id });
      let reached; const arrived = new Promise((resolve) => { reached = resolve; }); let release; const gate = new Promise((resolve) => { release = resolve; });
      const original = Payment.exists; let first = true;
      Payment.exists = function (...args) { const q = original.apply(this, args); const withSession = q.session; q.session = function (session) { return withSession.call(this, session).exec().then(async (value) => { if (first) { first = false; reached(); await gate; } return value; }); }; return q; };
      let pending; const res = response();
      try {
        pending = reservation.reserve(invoice._id, maker); await arrived;
        if (action === 'edit') { const body = invoice.toObject(); body.items[0].rate = 150; await invoiceController.updateInvoice({ params: { id: String(invoice._id) }, body, user: { _id: maker } }, res); }
        else await invoiceController.deleteInvoice({ params: { id: String(invoice._id) }, user: { _id: maker } }, res);
        assert.equal(res.result.statusCode, 200);
      } finally { release(); }
      try {
        if (action === 'edit') { const result = await pending; assert.equal(result.reservation.amountPaise, 15000); assert.equal((await Invoice.findById(invoice._id)).balanceDue, 150); }
        else { await assert.rejects(pending, /Invoice not found/); assert.equal(await Invoice.findById(invoice._id), null); }
      } finally { Payment.exists = original; }
      st.diagnostic(`${action} committed after reservation read and before its write; transaction retried against the committed state`);
    }
  });

  await t.test('test-only indexes enforce provider and webhook identities', async () => {
    // Explicitly created only after the exact disposable process and DB checks above.
    await Payment.collection.createIndex({ razorpayOrderId: 1 }, { unique: true, name: 'phase64_test_order_unique' });
    await Payment.collection.createIndex({ razorpayPaymentId: 1 }, { unique: true, sparse: true, name: 'phase64_test_payment_unique' });
    await WebhookEvent.collection.createIndex({ eventId: 1 }, { unique: true, name: 'phase64_test_event_unique' });
    assert.ok((await Payment.collection.indexes()).some((i) => i.name === 'phase64_test_order_unique' && i.unique));
    assert.ok((await Payment.collection.indexes()).some((i) => i.name === 'phase64_test_payment_unique' && i.unique && i.sparse));
    assert.ok((await WebhookEvent.collection.indexes()).some((i) => i.name === 'phase64_test_event_unique' && i.unique));
    await assert.rejects(() => WebhookEvent.create({ eventId: 'p64-signed-event', eventType: 'test' }), (error) => error.code === 11000);
  });

  await t.test('supplier payment idempotency replays identical payloads and conflicts on changes', async () => {
    await SupplierPayment.collection.createIndex({ idempotencyKey: 1 }, { name: 'phase64_test_supplier_key_unique', unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } });
    assert.ok((await SupplierPayment.collection.indexes()).some((index) => index.name === 'phase64_test_supplier_key_unique' && index.unique && index.partialFilterExpression?.idempotencyKey?.$type === 'string'));
    const { bill } = await billFixture(); await billService.submit(bill._id, submitter); await billService.approve(bill._id, checker);
    const ap = await AccountsPayable.findOne({ purchaseBill: bill._id });
    const input = { supplier: vendor._id, paymentMethod: 'CASH', idempotencyKey: 'p64-idem-replay', totalAmount: 20, allocations: [{ accountsPayable: ap._id, amount: 20 }] };
    const first = await supplierService.create(input, maker); assert.equal(first.idempotent, false);
    const retry = await supplierService.create({ ...input, supplier: String(vendor._id).toUpperCase(), totalAmount: '20.00', currency: 'INR', allocations: [{ amount: '20.00', accountsPayable: String(ap._id).toUpperCase() }] }, maker);
    assert.equal(retry.idempotent, true); assert.equal(String(retry.payment._id), String(first.payment._id));
    for (const changed of [{ totalAmount: 19 }, { currency: 'USD' }, { paymentMethod: 'UPI' }, { supplier: new mongoose.Types.ObjectId() }, { allocations: [{ accountsPayable: ap._id, amount: 19 }] }, { referenceNumber: 'OTHER' }, { paymentDate: '2020-01-01' }]) {
      await assert.rejects(() => supplierService.create({ ...input, ...changed }, maker), (error) => error.statusCode === 409 && error.businessCode === 'IDEMPOTENCY_CONFLICT');
    }
    assert.equal(await SupplierPayment.countDocuments({ idempotencyKey: input.idempotencyKey }), 1);
    const persisted = await AccountsPayable.findById(ap._id); assert.equal(persisted.paidAmountMinor, 2000); assert.equal(persisted.outstandingAmountMinor, 0);
  });

  await t.test('same supplier idempotency key serializes identical and conflicting concurrent requests', async (st) => {
    for (const kind of ['identical', 'conflicting']) {
      for (let i = 0; i < 3; i++) {
        const fixtures = [];
        for (let n = 0; n < (kind === 'identical' ? 1 : 2); n++) { const { bill } = await billFixture(); await billService.submit(bill._id, submitter); await billService.approve(bill._id, checker); fixtures.push(await AccountsPayable.findOne({ purchaseBill: bill._id })); }
        const key = `p64-supplier-${kind}-${i}`;
        const input = (ap) => ({ supplier: vendor._id, paymentMethod: 'CASH', idempotencyKey: key, totalAmount: 20, allocations: [{ accountsPayable: ap._id, amount: 20 }] });
        const sync = barrier(2); const original = SupplierPayment.findOne;
        SupplierPayment.findOne = function (...args) { const q = original.apply(this, args); const withSession = q.session; q.session = function (session) { return withSession.call(this, session).exec().then(async (value) => { await sync.wait(); return value; }); }; return q; };
        let results; try { results = await Promise.allSettled([supplierService.create(input(fixtures[0]), maker), supplierService.create(input(fixtures[kind === 'identical' ? 0 : 1]), maker)]); } finally { SupplierPayment.findOne = original; }
        assert.ok(sync.arrivals() >= 2);
        if (kind === 'identical') { assert.equal(results.filter((x) => x.status === 'fulfilled').length, 2); assert.deepEqual(results.map((x) => x.value.idempotent).sort(), [false, true]); }
        else { assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1); const rejected = results.find((x) => x.status === 'rejected'); assert.equal(rejected.reason.businessCode, 'IDEMPOTENCY_CONFLICT'); }
        assert.equal(await SupplierPayment.countDocuments({ idempotencyKey: key }), 1);
        const balances = await Promise.all(fixtures.map((ap) => AccountsPayable.findById(ap._id))); assert.equal(balances.filter((ap) => ap.outstandingAmountMinor === 0).length, 1);
        if (kind === 'conflicting') assert.equal(balances.filter((ap) => ap.outstandingAmountMinor === 2000).length, 1);
        st.diagnostic(`${kind} iteration ${i + 1}: both key reads synchronized; outcomes=${results.map((r) => r.status).join('/')}; arrivals=${sync.arrivals()}`);
      }
    }
  });

  await t.test('concurrent reversal requests restore the payable only once', async (st) => {
    for (let i = 0; i < 3; i++) {
      const { bill } = await billFixture(); await billService.submit(bill._id, submitter); await billService.approve(bill._id, checker);
      const ap = await AccountsPayable.findOne({ purchaseBill: bill._id });
      const payment = (await supplierService.create({ supplier: vendor._id, paymentMethod: 'CASH', idempotencyKey: `p64-reverse-${i}`, totalAmount: 20, allocations: [{ accountsPayable: ap._id, amount: 20 }] }, maker)).payment;
      const sync = barrier(2); const original = SupplierPayment.findById;
      SupplierPayment.findById = function (...args) { const q = original.apply(this, args); const withSession = q.session; q.session = function (session) { return withSession.call(this, session).exec().then(async (value) => { await sync.wait(); return value; }); }; return q; };
      let results; try { results = await Promise.allSettled([supplierService.reverse(payment._id, maker, 'test'), supplierService.reverse(payment._id, maker, 'test')]); } finally { SupplierPayment.findById = original; }
      assert.ok(sync.arrivals() >= 2); assert.equal(results.filter((r) => r.status === 'fulfilled').length, 2);
      assert.deepEqual(results.map((r) => r.value.alreadyReversed).sort(), [false, true]);
      const after = await AccountsPayable.findById(ap._id); assert.equal(after.paidAmountMinor, 0); assert.equal(after.outstandingAmountMinor, 2000);
      const saved = await SupplierPayment.findById(payment._id); assert.equal(saved.status, 'REVERSED'); assert.equal(saved.auditTrail.filter((row) => row.action === 'REVERSED').length, 1);
      const updatedBill = await PurchaseBill.findById(bill._id); assert.equal(updatedBill.paidAmountMinor, 0); assert.equal(updatedBill.outstandingAmountMinor, 2000);
      st.diagnostic(`iteration ${i + 1}: both read RECORDED before writes; one reversal and one replay; read arrivals=${sync.arrivals()}`);
    }
  });

  await t.test('bill approval versus approval or rejection leaves one final state', async (st) => {
    for (const kind of ['approval', 'rejection']) {
      for (let i = 0; i < 3; i++) {
        const { po, bill } = await billFixture(); await billService.submit(bill._id, submitter);
        const sync = barrier(2); const original = PurchaseBill.findById;
        PurchaseBill.findById = function (...args) { const q = original.apply(this, args); const withSession = q.session; q.session = function (session) { return withSession.call(this, session).exec().then(async (value) => { await sync.wait(); return value; }); }; return q; };
        let results; try { results = await Promise.allSettled([billService.approve(bill._id, checker), kind === 'approval' ? billService.approve(bill._id, checker) : billService.reject(bill._id, checker, 'synthetic')]); } finally { PurchaseBill.findById = original; }
        assert.ok(sync.arrivals() >= 2); assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
        const current = await PurchaseBill.findById(bill._id); const count = await AccountsPayable.countDocuments({ purchaseBill: bill._id });
        assert.ok(['APPROVED', 'REJECTED'].includes(current.status)); assert.equal(count, current.status === 'APPROVED' ? 1 : 0);
        assert.ok(Number.isInteger((await PurchaseOrder.findById(po._id).select('+billingVersion')).billingVersion));
        st.diagnostic(`${kind} iteration ${i + 1}: both read submitted bill; outcomes=${results.map((r) => r.status).join('/')}; final=${current.status}; payable=${count}`);
      }
    }
  });

  await t.test('concurrent payment finalization and rollback use one persisted payment', async (st) => {
    const { invoice, payment } = await invoiceFixture();
    const originalUpdate = Invoice.findOneAndUpdate;
    Invoice.findOneAndUpdate = async () => { throw new Error('forced invoice update failure'); };
    try { await assert.rejects(() => finalizeSuccessfulPayment({ orderId: payment.razorpayOrderId, paymentId: 'p64-finalize-concurrent', amountPaise: 10000, currency: 'INR' }), /forced invoice update failure/); } finally { Invoice.findOneAndUpdate = originalUpdate; }
    assert.equal((await Payment.findById(payment._id)).status, 'Created');
    assert.equal((await Invoice.findById(invoice._id)).balanceDue, 100);
    const sync = barrier(2); const originalFind = Payment.findOne;
    Payment.findOne = function (...args) { const q = originalFind.apply(this, args); const withSession = q.session; q.session = function (session) { return withSession.call(this, session).exec().then(async (value) => { await sync.wait(); return value; }); }; return q; };
    let result; try { result = await Promise.allSettled([1, 2].map(() => finalizeSuccessfulPayment({ orderId: payment.razorpayOrderId, paymentId: 'p64-finalize-concurrent', amountPaise: 10000, currency: 'INR' }))); } finally { Payment.findOne = originalFind; }
    assert.ok(sync.arrivals() >= 2); assert.equal(result.filter((x) => x.status === 'fulfilled').length, 2);
    assert.deepEqual(result.map((x) => x.value.idempotent).sort(), [false, true]);
    const current = await Invoice.findById(invoice._id); assert.equal(current.balanceDue, 0); assert.equal(current.amountPaid, 100); assert.equal(current.paymentReferences.length, 1);
    assert.equal((await Payment.findById(payment._id)).status, 'Paid');
    st.diagnostic(`rollback kept payment Created and invoice balance 100; both finalizers read before writes; read arrivals=${sync.arrivals()}; one finalized and one replayed`);
  });

  await t.test('mismatched reservation and missing legacy invoice fail without financial writes', async () => {
    const { invoice, payment } = await invoiceFixture();
    const altered = await Payment.collection.updateOne({ _id: payment._id }, { $set: { reservationId: new mongoose.Types.ObjectId() } });
    assert.equal(altered.modifiedCount, 1);
    await assert.rejects(() => finalizeSuccessfulPayment({ orderId: payment.razorpayOrderId, paymentId: 'p64-bad-reservation', amountPaise: 10000, currency: 'INR' }), /reservation requires reconciliation/);
    assert.equal((await Invoice.findById(invoice._id)).balanceDue, 100); assert.equal((await Payment.findById(payment._id)).status, 'Created');
    const legacy = await Payment.create({ invoiceNumber: 'P64-LEGACY-MISSING', customerName: 'Synthetic', amount: 100, amountPaise: 10000, currency: 'INR', receipt: 'p64-legacy-missing', razorpayOrderId: 'p64-legacy-missing', status: 'Created', createdBy: maker });
    await assert.rejects(() => finalizeSuccessfulPayment({ orderId: legacy.razorpayOrderId, paymentId: 'p64-legacy-payment', amountPaise: 10000, currency: 'INR' }), /no invoice/);
    assert.equal((await Payment.findById(legacy._id)).status, 'Created');
  });

  await t.test('two different payment identities cannot both finalize the same invoice', async () => {
    const { invoice, payment } = await invoiceFixture();
    const competing = await Payment.create({ invoice: invoice._id, invoiceNumber: invoice.invoiceNumber, customerName: invoice.customerName, amount: 100, amountPaise: 10000, currency: 'INR', receipt: `p64-competitor-${serial}`, razorpayOrderId: `p64-competitor-${serial}`, status: 'Retryable', createdBy: maker });
    const sync = barrier(2); const original = Payment.findOne;
    Payment.findOne = function (...args) { const q = original.apply(this, args); const withSession = q.session; q.session = function (session) { return withSession.call(this, session).exec().then(async (value) => { await sync.wait(); return value; }); }; return q; };
    let results; try { results = await Promise.allSettled([payment, competing].map((p, i) => finalizeSuccessfulPayment({ orderId: p.razorpayOrderId, paymentId: `p64-different-${serial}-${i}`, amountPaise: 10000, currency: 'INR' }))); } finally { Payment.findOne = original; }
    assert.ok(sync.arrivals() >= 2); assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    const current = await Invoice.findById(invoice._id); assert.equal(current.amountPaid, 100); assert.equal(current.balanceDue, 0); assert.equal(current.paymentReferences.length, 1);
    assert.equal(await Payment.countDocuments({ invoice: invoice._id, status: 'Paid' }), 1);
  });

  await t.test('webhook before local payment remains retryable and succeeds later', async (st) => {
    const original = process.env.RAZORPAY_WEBHOOK_SECRET; process.env.RAZORPAY_WEBHOOK_SECRET = 'phase64-synthetic-secret';
    const app = express(); app.post('/webhook', express.raw({ type: 'application/json' }), razorpayWebhook);
    const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    st.after(async () => { await new Promise((resolve) => server.close(resolve)); if (original === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET; else process.env.RAZORPAY_WEBHOOK_SECRET = original; });
    const { invoice, payment } = await invoiceFixture(); const saved = payment.toObject(); await Payment.deleteOne({ _id: payment._id });
    const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'p64-early-payment', order_id: payment.razorpayOrderId, amount: 10000, currency: 'INR', status: 'captured', captured: true } } } });
    const send = () => fetch(`http://127.0.0.1:${server.address().port}/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-signature': crypto.createHmac('sha256', 'phase64-synthetic-secret').update(body).digest('hex'), 'x-razorpay-event-id': 'p64-early-event' }, body });
    assert.equal((await send()).status, 503); assert.equal((await WebhookEvent.findOne({ eventId: 'p64-early-event' })).status, 'Received');
    assert.equal((await Invoice.findById(invoice._id)).balanceDue, 100); await Payment.create(saved);
    assert.equal((await send()).status, 200); assert.equal((await WebhookEvent.findOne({ eventId: 'p64-early-event' })).status, 'Processed');
    assert.equal((await Invoice.findById(invoice._id)).balanceDue, 0);
  });

  await t.test('signed duplicate webhook is idempotent; different payload with same event ID is rejected', async (st) => {
    const original = process.env.RAZORPAY_WEBHOOK_SECRET; process.env.RAZORPAY_WEBHOOK_SECRET = 'phase64-synthetic-secret';
    const app = express(); app.post('/webhook', express.raw({ type: 'application/json' }), razorpayWebhook);
    const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    st.after(async () => { await new Promise((resolve) => server.close(resolve)); if (original === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET; else process.env.RAZORPAY_WEBHOOK_SECRET = original; });
    const { invoice, payment } = await invoiceFixture();
    const makeBody = (id) => JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id, order_id: payment.razorpayOrderId, amount: 10000, currency: 'INR', status: 'captured', captured: true } } } });
    const send = (body) => fetch(`http://127.0.0.1:${server.address().port}/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-signature': crypto.createHmac('sha256', 'phase64-synthetic-secret').update(body).digest('hex'), 'x-razorpay-event-id': 'p64-duplicate-event' }, body });
    const body = makeBody('p64-webhook-duplicate'); assert.equal((await send(body)).status, 200); assert.equal((await send(body)).status, 200);
    assert.equal((await send(makeBody('p64-webhook-other'))).status, 409);
    assert.equal((await Invoice.findById(invoice._id)).paymentReferences.length, 1);
    assert.equal(await WebhookEvent.countDocuments({ eventId: 'p64-duplicate-event' }), 1);
  });

  await t.test('concurrent signed deliveries share one indexed webhook event', async (st) => {
    const originalSecret = process.env.RAZORPAY_WEBHOOK_SECRET; process.env.RAZORPAY_WEBHOOK_SECRET = 'phase64-synthetic-secret';
    const app = express(); app.post('/webhook', express.raw({ type: 'application/json' }), razorpayWebhook);
    const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    st.after(async () => { await new Promise((resolve) => server.close(resolve)); if (originalSecret === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET; else process.env.RAZORPAY_WEBHOOK_SECRET = originalSecret; });
    const { invoice, payment } = await invoiceFixture();
    const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'p64-concurrent-event-payment', order_id: payment.razorpayOrderId, amount: 10000, currency: 'INR', status: 'captured', captured: true } } } });
    const send = () => fetch(`http://127.0.0.1:${server.address().port}/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-signature': crypto.createHmac('sha256', 'phase64-synthetic-secret').update(body).digest('hex'), 'x-razorpay-event-id': 'p64-concurrent-event' }, body });
    const sync = barrier(2); const originalCreate = WebhookEvent.create;
    WebhookEvent.create = async function (...args) { await sync.wait(); return originalCreate.apply(this, args); };
    let responses; try { responses = await Promise.all([send(), send()]); } finally { WebhookEvent.create = originalCreate; }
    assert.ok(sync.arrivals() >= 2); assert.ok(responses.every((r) => [200, 503].includes(r.status))); assert.ok(responses.some((r) => r.status === 200));
    assert.equal(await WebhookEvent.countDocuments({ eventId: 'p64-concurrent-event' }), 1);
    assert.equal((await WebhookEvent.findOne({ eventId: 'p64-concurrent-event' })).status, 'Processed');
    assert.equal((await Invoice.findById(invoice._id)).paymentReferences.length, 1);
    st.diagnostic('two signed deliveries synchronized before event insertion; unique index kept one event and one financial effect');
  });

  await t.test('historical unhashed events fail closed and abandoned leases are retried', async (st) => {
    const originalSecret = process.env.RAZORPAY_WEBHOOK_SECRET; process.env.RAZORPAY_WEBHOOK_SECRET = 'phase64-synthetic-secret';
    const app = express(); app.post('/webhook', express.raw({ type: 'application/json' }), razorpayWebhook);
    const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    st.after(async () => { await new Promise((resolve) => server.close(resolve)); if (originalSecret === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET; else process.env.RAZORPAY_WEBHOOK_SECRET = originalSecret; });
    const { invoice, payment } = await invoiceFixture();
    const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'p64-abandoned-payment', order_id: payment.razorpayOrderId, amount: 10000, currency: 'INR', status: 'captured', captured: true } } } });
    const send = (eventId) => fetch(`http://127.0.0.1:${server.address().port}/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-signature': crypto.createHmac('sha256', 'phase64-synthetic-secret').update(body).digest('hex'), 'x-razorpay-event-id': eventId }, body });
    await WebhookEvent.create({ eventId: 'p64-unhashed', eventType: 'payment.captured', status: 'Processed' });
    assert.equal((await send('p64-unhashed')).status, 409); assert.equal((await Invoice.findById(invoice._id)).balanceDue, 100);
    await WebhookEvent.create({ eventId: 'p64-abandoned', eventType: 'payment.captured', payloadHash: crypto.createHash('sha256').update(body).digest('hex'), status: 'Processing', leaseToken: 'interrupted-worker', leaseUntil: new Date(Date.now() + 60000) });
    assert.equal((await send('p64-abandoned')).status, 503); assert.equal((await Invoice.findById(invoice._id)).balanceDue, 100);
    await WebhookEvent.collection.updateOne({ eventId: 'p64-abandoned' }, { $set: { leaseUntil: new Date(0) } });
    assert.equal((await send('p64-abandoned')).status, 200); assert.equal((await Invoice.findById(invoice._id)).balanceDue, 0);
    assert.equal((await WebhookEvent.findOne({ eventId: 'p64-abandoned' })).status, 'Processed');
  });

  await t.test('expired webhook worker cannot commit after a second worker claims its lease', async (st) => {
    const originalSecret = process.env.RAZORPAY_WEBHOOK_SECRET; process.env.RAZORPAY_WEBHOOK_SECRET = 'phase64-synthetic-secret';
    const app = express(); app.post('/webhook', express.raw({ type: 'application/json' }), razorpayWebhook);
    const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    st.after(async () => { await new Promise((resolve) => server.close(resolve)); if (originalSecret === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET; else process.env.RAZORPAY_WEBHOOK_SECRET = originalSecret; });
    const { invoice, payment } = await invoiceFixture(); const eventId = 'p64-expired-lease';
    const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'p64-lease-payment', order_id: payment.razorpayOrderId, amount: 10000, currency: 'INR', status: 'captured', captured: true } } } });
    const send = () => fetch(`http://127.0.0.1:${server.address().port}/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-signature': crypto.createHmac('sha256', 'phase64-synthetic-secret').update(body).digest('hex'), 'x-razorpay-event-id': eventId }, body });
    let reached; const arrived = new Promise((resolve) => { reached = resolve; }); let release; const gate = new Promise((resolve) => { release = resolve; });
    let reclaimed; const secondClaimed = new Promise((resolve) => { reclaimed = resolve; });
    const originalUpdate = WebhookEvent.updateOne; const originalClaim = WebhookEvent.findOneAndUpdate; let first = true;
    WebhookEvent.updateOne = async function (...args) { if (args[1]?.$set?.status === 'Processed' && first) { first = false; reached(); await gate; } return originalUpdate.apply(this, args); };
    WebhookEvent.findOneAndUpdate = function (...args) { const q = originalClaim.apply(this, args); return q.then((value) => { if (value?.attempts === 2) reclaimed(); return value; }); };
    let oldRequest; let newRequest; let responses;
    try {
      oldRequest = send(); await arrived;
      const expired = await WebhookEvent.collection.updateOne({ eventId }, { $set: { leaseUntil: new Date(0) } }); assert.equal(expired.modifiedCount, 1);
      newRequest = send(); await secondClaimed;
    } finally { release(); }
    try { responses = await Promise.all([oldRequest, newRequest]); } finally { WebhookEvent.updateOne = originalUpdate; WebhookEvent.findOneAndUpdate = originalClaim; }
    assert.equal(responses[0].status, 503); assert.equal(responses[1].status, 200);
    const current = await Invoice.findById(invoice._id); assert.equal(current.paymentStatus, 'Paid'); assert.equal(current.paymentReferences.length, 1);
    const event = await WebhookEvent.findOne({ eventId }); assert.equal(event.status, 'Processed'); assert.equal(event.attempts, 2);
    st.diagnostic('old transaction paused before event commit; lease expired and new token claimed; old transaction rolled back; new owner committed once');
  });

  await t.test('remaining test-only unique and partial indexes enforce synthetic duplicate boundaries', async () => {
    await Payment.collection.createIndex({ receipt: 1 }, { name: 'phase64_test_receipt_unique', unique: true });
    await Payment.collection.createIndex({ invoice: 1 }, { name: 'phase64_test_invoice_created_unique', unique: true, partialFilterExpression: { status: 'Created', invoice: { $type: 'objectId' } } });
    await Payment.collection.createIndex({ invoice: 1 }, { name: 'phase64_test_invoice_paid_unique', unique: true, partialFilterExpression: { status: 'Paid', invoice: { $type: 'objectId' } } });
    await AccountsPayable.collection.createIndex({ purchaseBill: 1 }, { name: 'phase64_test_payable_bill_unique', unique: true });
    await SupplierPayment.collection.createIndex({ supplier: 1, paymentMethod: 1, normalizedReferenceNumber: 1 }, { name: 'phase64_test_supplier_reference_unique', unique: true, partialFilterExpression: { normalizedReferenceNumber: { $type: 'string', $gt: '' } } });
    await Invoice.collection.createIndex({ invoiceNumber: 1 }, { name: 'phase64_test_invoice_number_unique', unique: true });
    await PurchaseBill.collection.createIndex({ supplier: 1, normalizedSupplierInvoiceNumber: 1 }, { name: 'phase64_test_bill_vendor_invoice_unique', unique: true });
    const indexed = await Payment.collection.indexes();
    assert.ok(indexed.some((x) => x.name === 'phase64_test_invoice_created_unique' && x.unique && x.partialFilterExpression.status === 'Created'));
    assert.ok(indexed.some((x) => x.name === 'phase64_test_invoice_paid_unique' && x.unique && x.partialFilterExpression.status === 'Paid'));
    const iid = new mongoose.Types.ObjectId();
    const raw = (name, status) => ({ invoice: iid, status, receipt: `p64-idx-${name}`, razorpayOrderId: `p64-idx-${name}` });
    await Payment.collection.insertOne(raw('created1', 'Created'));
    await assert.rejects(() => Payment.collection.insertOne(raw('created2', 'Created')), (e) => e.code === 11000);
    await Payment.collection.insertOne(raw('retry1', 'Retryable'));
    await Payment.collection.insertOne(raw('paid1', 'Paid'));
    await assert.rejects(() => Payment.collection.insertOne(raw('paid2', 'Paid')), (e) => e.code === 11000);
    await assert.rejects(() => Payment.collection.insertOne({ receipt: 'p64-idx-created1', razorpayOrderId: 'p64-idx-unique-order' }), (e) => e.code === 11000);
    await assert.rejects(() => Payment.collection.insertOne({ receipt: 'p64-idx-unique-receipt', razorpayOrderId: 'p64-idx-created1' }), (e) => e.code === 11000);
    await Payment.collection.insertOne({ receipt: 'p64-idx-provider1', razorpayOrderId: 'p64-idx-provider1', razorpayPaymentId: 'p64-idx-providerpay' });
    await assert.rejects(() => Payment.collection.insertOne({ receipt: 'p64-idx-provider2', razorpayOrderId: 'p64-idx-provider2', razorpayPaymentId: 'p64-idx-providerpay' }), (e) => e.code === 11000);
    const bill = await PurchaseBill.findOne().lean(); const payable = await AccountsPayable.findOne().lean(); const invoice = await Invoice.findOne().lean();
    await assert.rejects(() => AccountsPayable.collection.insertOne({ purchaseBill: payable.purchaseBill }), (e) => e.code === 11000);
    await assert.rejects(() => Invoice.collection.insertOne({ invoiceNumber: invoice.invoiceNumber }), (e) => e.code === 11000);
    await assert.rejects(() => PurchaseBill.collection.insertOne({ supplier: bill.supplier, normalizedSupplierInvoiceNumber: bill.normalizedSupplierInvoiceNumber }), (e) => e.code === 11000);
    await assert.rejects(() => SupplierPayment.collection.insertOne({ idempotencyKey: 'p64-idem-replay' }), (e) => e.code === 11000);
    const ref = { supplier: vendor._id, paymentMethod: 'UPI', normalizedReferenceNumber: 'P64-UNIQUE-REFERENCE' };
    await SupplierPayment.collection.insertOne(ref); await assert.rejects(() => SupplierPayment.collection.insertOne({ ...ref, _id: new mongoose.Types.ObjectId() }), (e) => e.code === 11000);
    await SupplierPayment.collection.insertOne({ supplier: vendor._id, paymentMethod: 'CASH', normalizedReferenceNumber: '' });
    await SupplierPayment.collection.insertOne({ supplier: vendor._id, paymentMethod: 'CASH', normalizedReferenceNumber: '' });
  });
});
