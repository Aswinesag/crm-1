const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const path = require('path');
const express = require('express');
const Category = require('../models/Category');
const Unit = require('../models/Unit');
const RawMaterial = require('../models/RawMaterial');
const Warehouse = require('../models/Warehouse');
const Vendor = require('../models/Vendor');
const PurchaseRequisition = require('../models/PurchaseRequisition');
const PurchaseOrder = require('../models/PurchaseOrder');
const RFQ = require('../models/RFQ');
const GRN = require('../models/grn/grnModel');
const InventoryTransaction = require('../models/InventoryTransaction');
const PurchaseBill = require('../models/PurchaseBill');
const AccountsPayable = require('../models/AccountsPayable');
const User = require('../models/User');
const SuperAdminGuard = require('../models/SuperAdminGuard');
const Role = require('../models/Role');
const PermissionRegistry = require('../models/PermissionRegistry');
const procurement = require('../services/procurementIdentityService');
const bills = require('../services/purchaseBillService');
const grns = require('../services/grnService');
const prController = require('../controllers/purchaseRequisition/purchaseRequisitionController');
const poController = require('../controllers/purchaseOrder/purchaseOrderController');
const { withSuperAdminRemovalGuard, assertNotLastActiveSuperAdmin } = require('../services/userAdministrationService');
const XLSX = require('xlsx');
const { buildRegistryFromWorkbook, getPermissionDecision, DEFAULT_WORKBOOK_PATH, ACTIONS, MODULES, ROLES } = require('../services/rbacRegistryService');
const { resolvePermission } = require('../services/authorizationService');
const { issueSessionToken } = require('../utils/authSession');

// DESTRUCTIVE: the cleanup hook drops the dedicated database. This suite only
// runs when the URI, replica-set name, local port, data path, and process ID
// identify the isolated disposable server created for this validation.
const uri = process.env.MAKER_CHECKER_TEST_MONGODB_URI;
const response = () => ({ code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });
const transition = async (controller, id, actor, status, body = {}) => {
  const res = response();
  await controller({ params: { id }, user: { _id: actor }, body: { ...body, status } }, res);
  return res;
};

test('real replica-set maker-checker, conversion, transaction rollback and concurrency', { skip: !uri }, async (t) => {
  const parsed = new URL(uri);
  if (parsed.protocol !== 'mongodb:' || parsed.host !== '127.0.0.1:37197'
    || parsed.pathname !== '/codex-rbac-maker-checker-test' || parsed.searchParams.get('replicaSet') !== 'codexRbacValidation') {
    throw new Error('Refusing to run destructive tests outside the dedicated disposable replica set');
  }
  await mongoose.connect(uri);
  const admin = mongoose.connection.db.admin();
  const status = await admin.serverStatus();
  const opts = (await admin.command({ getCmdLineOpts: 1 })).parsed;
  const expectedPid = Number(process.env.MAKER_CHECKER_EXPECTED_MONGOD_PID);
  const expectedPath = path.resolve(__dirname, '../../.tmp-rbac-repl-37197').toLowerCase();
  if (!Number.isSafeInteger(expectedPid) || expectedPid <= 0 || status.pid !== expectedPid || opts.replication?.replSet !== 'codexRbacValidation'
    || path.resolve(opts.storage?.dbPath || '').toLowerCase() !== expectedPath) {
    await mongoose.disconnect();
    throw new Error('Replica-set identity mismatch');
  }
  t.after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  await Promise.all([PurchaseRequisition.init(), PurchaseOrder.init(), RFQ.init(), GRN.init(), PurchaseBill.init(), AccountsPayable.init(), InventoryTransaction.init(), SuperAdminGuard.init(), Role.init(), PermissionRegistry.init()]);
  const maker = new mongoose.Types.ObjectId(), submitter = new mongoose.Types.ObjectId(), checker = new mongoose.Types.ObjectId();
  const category = await Category.create({ name: 'Maker Checker Test' });
  const unit = await Unit.create({ name: 'Test Each', shortName: 'EA' });
  const material = await RawMaterial.create({ materialCode: 'MC-RM', materialName: 'Test Material', category: category._id, unit: unit._id });
  const warehouse = await Warehouse.create({ warehouseCode: 'MC-WH', warehouseName: 'Test Warehouse', location: 'Test' });
  const vendor = await Vendor.create({ vendorCode: 'MC-V', vendorName: 'Test Vendor', email: 'mc-v@example.test' });
  let sequence = 0;
  const draftPR = () => procurement.createRequisition({ requisitionNo: `MC-PR-${++sequence}`, department: 'Test', status: 'DRAFT', items: [{ itemType: 'RawMaterial', item: material._id, requestedQuantity: 3 }] }, maker);
  const prepareRFQ = async () => {
    const pr = await draftPR();
    assert.equal((await transition(prController.updatePurchaseRequisitionStatus, pr._id, submitter, 'PENDING')).code, 200);
    assert.equal((await transition(prController.updatePurchaseRequisitionStatus, pr._id, checker, 'APPROVED')).code, 200);
    const rfq = (await procurement.createRFQFromPR(pr._id, { vendorIds: [vendor._id] }, maker)).rfq;
    await procurement.submitQuotation(rfq._id, { vendorId: vendor._id, lines: [{ rfqLineId: rfq.items[0]._id, quotedQuantity: 3, unitPrice: 10 }] });
    const latest = await RFQ.findById(rfq._id);
    return { pr, rfq: latest, input: { quotationId: latest.quotations[0]._id, warehouseId: warehouse._id, items: [{ rfqLineId: latest.items[0]._id, quantity: 3 }] } };
  };

  await t.test('PR submission persists authenticated actor and separates maker and submitter from reviewer', async () => {
    const pr = await draftPR();
    const submitted = await transition(prController.updatePurchaseRequisitionStatus, pr._id, submitter, 'PENDING', { submittedBy: checker });
    assert.equal(submitted.code, 200);
    let current = await PurchaseRequisition.findById(pr._id);
    assert.equal(String(current.requestedBy), String(maker)); assert.equal(String(current.submittedBy), String(submitter)); assert.ok(current.submittedAt);
    assert.equal((await transition(prController.updatePurchaseRequisitionStatus, pr._id, submitter, 'PENDING')).code, 409);
    for (const actor of [maker, submitter]) for (const status of ['APPROVED', 'REJECTED']) {
      assert.equal((await transition(prController.updatePurchaseRequisitionStatus, pr._id, actor, status, { requestedBy: checker, submittedBy: checker })).code, 403);
    }
    assert.equal((await transition(prController.updatePurchaseRequisitionStatus, pr._id, checker, 'APPROVED', { approvedBy: maker })).code, 200);
    current = await PurchaseRequisition.findById(pr._id); assert.equal(String(current.approvedBy), String(checker));
    assert.equal((await transition(prController.updatePurchaseRequisitionStatus, pr._id, checker, 'APPROVED')).code, 409);
  });

  await t.test('concurrent PR submissions result in exactly one recorded submitter', async () => {
    const pr = await draftPR();
    const results = await Promise.all([
      transition(prController.updatePurchaseRequisitionStatus, pr._id, maker, 'PENDING'),
      transition(prController.updatePurchaseRequisitionStatus, pr._id, submitter, 'PENDING'),
    ]);
    assert.deepEqual(results.map((result) => result.code).sort(), [200, 409]);
    const current = await PurchaseRequisition.findById(pr._id);
    assert.equal(current.status, 'PENDING');
    assert.ok([String(maker), String(submitter)].includes(String(current.submittedBy)));
    assert.ok(current.submittedAt);
  });

  await t.test('RFQ conversion creates one draft; failed conversion rolls back all allocations', async () => {
    const rollback = await prepareRFQ();
    const original = PurchaseOrder.create;
    PurchaseOrder.create = async () => { throw new Error('forced PO creation failure'); };
    try { await assert.rejects(procurement.createPOFromRFQ(rollback.rfq._id, rollback.input, maker), /forced PO creation failure/); }
    finally { PurchaseOrder.create = original; }
    assert.equal((await RFQ.findById(rollback.rfq._id)).items[0].orderedQuantity, 0);
    assert.equal((await PurchaseRequisition.findById(rollback.pr._id)).items[0].orderedQuantity, 0);
    assert.equal(await PurchaseOrder.countDocuments({ sourceRFQ: rollback.rfq._id }), 0);

    const fixture = await prepareRFQ();
    const races = await Promise.allSettled([procurement.createPOFromRFQ(fixture.rfq._id, fixture.input, maker), procurement.createPOFromRFQ(fixture.rfq._id, fixture.input, maker)]);
    assert.ok(races.some((entry) => entry.status === 'fulfilled'));
    assert.equal(await PurchaseOrder.countDocuments({ sourceRFQ: fixture.rfq._id }), 1);
    const po = await PurchaseOrder.findOne({ sourceRFQ: fixture.rfq._id });
    assert.equal(po.status, 'DRAFT'); assert.equal((await RFQ.findById(fixture.rfq._id)).items[0].orderedQuantity, 3);
    assert.equal((await PurchaseRequisition.findById(fixture.pr._id)).items[0].orderedQuantity, 3);
    assert.equal((await transition(poController.updatePOStatus, po._id, maker, 'APPROVED')).code, 403);
    assert.equal((await RFQ.findById(fixture.rfq._id)).items[0].orderedQuantity, 3);
    const blocked = await transition(poController.updatePOStatus, po._id, maker, 'CANCELLED');
    assert.equal(blocked.code, 409); assert.equal((await RFQ.findById(fixture.rfq._id)).items[0].orderedQuantity, 3);
    await assert.rejects(grns.prepareDraft({ purchaseOrder: po._id, warehouse: warehouse._id, items: [{ poLineId: po.items[0]._id, quantityReceived: 1 }] }, maker), /cannot accept/);
    const approvals = await Promise.all([transition(poController.updatePOStatus, po._id, checker, 'APPROVED'), transition(poController.updatePOStatus, po._id, new mongoose.Types.ObjectId(), 'APPROVED')]);
    assert.deepEqual(approvals.map((r) => r.code).sort(), [200, 409]);
    assert.equal((await transition(poController.updatePOStatus, po._id, checker, 'APPROVED')).code, 409);
    assert.equal(await InventoryTransaction.countDocuments({ referenceId: String(po._id) }), 0);
    const approved = await PurchaseOrder.findById(po._id);
    const grn = await grns.prepareDraft({ purchaseOrder: po._id, warehouse: warehouse._id, items: [{ poLineId: approved.items[0]._id, quantityReceived: 3 }] }, maker);
    await grns.post(grn._id, maker);
    assert.equal(await InventoryTransaction.countDocuments({ referenceType: 'GRN', referenceId: String(grn._id) }), 1);
    assert.equal((await grns.post(grn._id, maker)).alreadyPosted, true);
    assert.equal(await InventoryTransaction.countDocuments({ referenceType: 'GRN', referenceId: String(grn._id) }), 1);
    const bill = await bills.createDraft({ purchaseOrder: po._id, supplier: vendor._id, supplierInvoiceNumber: 'MC-BILL', invoiceDate: new Date(), lines: [{ poLineId: approved.items[0]._id, quantity: 3, unitPrice: 10 }] }, maker);
    await bills.submit(bill._id, submitter);
    await assert.rejects(bills.submit(bill._id, submitter), /cannot be submitted/);
    await assert.rejects(bills.approve(bill._id, maker), (err) => err.statusCode === 403);
    await assert.rejects(bills.approve(bill._id, submitter), (err) => err.statusCode === 403);
    assert.equal(await AccountsPayable.countDocuments({ purchaseBill: bill._id }), 0);
    const createPayable = AccountsPayable.create;
    AccountsPayable.create = async () => { throw new Error('forced payable creation failure'); };
    try { await assert.rejects(bills.approve(bill._id, checker), /forced payable creation failure/); }
    finally { AccountsPayable.create = createPayable; }
    assert.equal((await PurchaseBill.findById(bill._id)).status, 'SUBMITTED');
    assert.equal(await AccountsPayable.countDocuments({ purchaseBill: bill._id }), 0);
    const outcomes = await Promise.allSettled([bills.approve(bill._id, checker), bills.approve(bill._id, new mongoose.Types.ObjectId())]);
    assert.equal(outcomes.filter((item) => item.status === 'fulfilled').length, 1);
    assert.equal(await AccountsPayable.countDocuments({ purchaseBill: bill._id }), 1);
    await assert.rejects(bills.approve(bill._id, checker), /Only submitted/);
  });

  await t.test('concurrent PO approval and cancellation preserve a valid final state', async () => {
    const po = await PurchaseOrder.create({ poNumber: 'MC-APPROVE-CANCEL', vendorId: vendor._id, warehouseId: warehouse._id, items: [{ itemType: 'RawMaterial', item: material._id, quantity: 1 }], status: 'DRAFT', createdBy: maker });
    const outcomes = await Promise.all([
      transition(poController.updatePOStatus, po._id, checker, 'APPROVED'),
      transition(poController.updatePOStatus, po._id, maker, 'CANCELLED'),
    ]);
    assert.ok(outcomes.every((result) => [200, 409].includes(result.code)));
    assert.ok(outcomes.some((result) => result.code === 200));
    const current = await PurchaseOrder.findById(po._id);
    assert.ok(['APPROVED', 'CANCELLED'].includes(current.status));
    if (current.status === 'APPROVED') assert.equal(String(current.approvedBy), String(checker));
    assert.equal(await GRN.countDocuments({ purchaseOrder: po._id }), 0);
  });

  await t.test('cancelled PO cannot receive goods', async () => {
    const po = await PurchaseOrder.create({ poNumber: 'MC-CANCELLED', vendorId: vendor._id, warehouseId: warehouse._id, items: [{ itemType: 'RawMaterial', item: material._id, quantity: 1 }], status: 'CANCELLED', createdBy: maker });
    await assert.rejects(grns.prepareDraft({ purchaseOrder: po._id, warehouse: warehouse._id, items: [{ poLineId: po.items[0]._id, quantityReceived: 1 }] }, maker), /cannot accept/);
  });

  await t.test('foreign warehouse, PO line and supplier cannot be substituted', async () => {
    const foreignWarehouse = await Warehouse.create({ warehouseCode: 'MC-FOREIGN', warehouseName: 'Foreign Warehouse', location: 'Test' });
    const foreignVendor = await Vendor.create({ vendorCode: 'MC-OTHER', vendorName: 'Other Vendor', email: 'mc-other@example.test' });
    const po = await PurchaseOrder.create({ poNumber: 'MC-RELATIONSHIP', vendorId: vendor._id, warehouseId: warehouse._id, items: [{ itemType: 'RawMaterial', item: material._id, quantity: 2 }], status: 'APPROVED', createdBy: maker });
    const beforeGRN = await GRN.countDocuments({ purchaseOrder: po._id });
    await assert.rejects(grns.prepareDraft({ purchaseOrder: po._id, warehouse: foreignWarehouse._id, items: [{ poLineId: po.items[0]._id, quantityReceived: 1 }] }, maker), /warehouse must match/i);
    await assert.rejects(grns.prepareDraft({ purchaseOrder: po._id, warehouse: warehouse._id, items: [{ poLineId: new mongoose.Types.ObjectId(), quantityReceived: 1 }] }, maker), /does not match a Purchase Order line/i);
    await assert.rejects(bills.preview({ purchaseOrder: po._id, supplier: foreignVendor._id, lines: [{ poLineId: po.items[0]._id, quantity: 1, unitPrice: 1 }] }), /Supplier must match/i);
    assert.equal(await GRN.countDocuments({ purchaseOrder: po._id }), beforeGRN);
    assert.equal(await PurchaseBill.countDocuments({ purchaseOrder: po._id }), 0);
  });

  await t.test('RFQ vendor deleted during conversion cannot be recorded', async () => {
    const disposableVendor = await Vendor.create({ vendorCode: 'MC-RACE-V', vendorName: 'Racing Vendor', email: 'mc-race@example.test' });
    const pr = await draftPR();
    assert.equal((await transition(prController.updatePurchaseRequisitionStatus, pr._id, submitter, 'PENDING')).code, 200);
    assert.equal((await transition(prController.updatePurchaseRequisitionStatus, pr._id, checker, 'APPROVED')).code, 200);
    let reached; const arrived = new Promise((resolve) => { reached = resolve; }); let release; const gate = new Promise((resolve) => { release = resolve; });
    const original = Vendor.findOneAndUpdate; let waiting = true;
    Vendor.findOneAndUpdate = async function (...args) { if (waiting && args[1]?.$inc?.__v) { waiting = false; reached(); await gate; } return original.apply(this, args); };
    let pending;
    try { pending = procurement.createRFQFromPR(pr._id, { vendorIds: [disposableVendor._id] }, maker); await arrived; await Vendor.deleteOne({ _id: disposableVendor._id }); }
    finally { release(); }
    try { await assert.rejects(pending, /selected vendors are invalid/i); } finally { Vendor.findOneAndUpdate = original; }
    assert.equal(await RFQ.countDocuments({ sourceRequisition: pr._id }), 0);
    assert.equal((await PurchaseRequisition.findById(pr._id)).status, 'APPROVED');
  });

  await t.test('PO warehouse deleted during conversion rolls back RFQ and PR allocations', async () => {
    const fixture = await prepareRFQ();
    const disposableWarehouse = await Warehouse.create({ warehouseCode: 'MC-RACE-WH', warehouseName: 'Racing Warehouse', location: 'Test' });
    const input = { ...fixture.input, warehouseId: disposableWarehouse._id };
    let reached; const arrived = new Promise((resolve) => { reached = resolve; }); let release; const gate = new Promise((resolve) => { release = resolve; });
    const original = Warehouse.findOneAndUpdate; let waiting = true;
    Warehouse.findOneAndUpdate = async function (...args) { if (waiting && args[1]?.$inc?.__v) { waiting = false; reached(); await gate; } return original.apply(this, args); };
    let pending;
    try { pending = procurement.createPOFromRFQ(fixture.rfq._id, input, maker); await arrived; await Warehouse.deleteOne({ _id: disposableWarehouse._id }); }
    finally { release(); }
    try { await assert.rejects(pending, /Warehouse not found/i); } finally { Warehouse.findOneAndUpdate = original; }
    assert.equal(await PurchaseOrder.countDocuments({ sourceRFQ: fixture.rfq._id }), 0);
    assert.equal((await RFQ.findById(fixture.rfq._id)).items[0].orderedQuantity, 0);
    assert.equal((await PurchaseRequisition.findById(fixture.pr._id)).items[0].orderedQuantity, 0);
  });

  await t.test('real SuperAdminGuard serialization preserves an active administrator', async () => {
    const users = await User.create([{ name: 'Test A', email: 'super-a@example.test', password: 'test-pass', phoneNum: '1', role: 'Super Admin' }, { name: 'Test B', email: 'super-b@example.test', password: 'test-pass', phoneNum: '2', role: 'Super Admin' }]);
    const remove = (id) => withSuperAdminRemovalGuard({ mutate: async (session) => { const user = await User.findById(id).session(session); await assertNotLastActiveSuperAdmin({ user, UserModel: User, session }); user.userDeleted = true; await user.save({ session }); } });
    const results = await Promise.allSettled(users.map((user) => remove(user._id)));
    assert.equal(results.filter((item) => item.status === 'fulfilled').length, 1);
    assert.equal(await User.countDocuments({ role: 'Super Admin', userDeleted: false }), 1);
    assert.ok(await SuperAdminGuard.exists({ _id: 'active-super-admin' }));
  });

  await t.test('persisted registry allows exact permissions and denies unknown roles', async () => {
    const registry = buildRegistryFromWorkbook();
    await PermissionRegistry.create({ ...registry, active: true });
    const stored = await PermissionRegistry.findOne({ version: registry.version }).lean();
    assert.equal(stored.permissions.length, 420);
    const workbook = XLSX.readFile(DEFAULT_WORKBOOK_PATH);
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets['ERP Permission Matrix'], { header: 1, defval: '' });
    let checked = 0;
    MODULES.forEach((module, moduleIndex) => {
      assert.equal(String(rows[moduleIndex + 1][0]).trim(), module.displayName);
      ROLES.forEach((role, roleIndex) => {
        assert.equal(String(rows[0][roleIndex + 1]).trim(), role.displayName);
        const cell = String(rows[moduleIndex + 1][roleIndex + 1] || '').replace(/\s+/g, '');
        ACTIONS.forEach((action) => {
          const expected = new RegExp(`✓${action.workbookCode}(?=✓|✗|$)`).test(cell);
          assert.equal(getPermissionDecision(stored, role.key, module.key, action.key), expected, `${role.key}/${module.key}/${action.key}`);
          checked += 1;
        });
      });
    });
    assert.equal(checked, 3360);
    const role = registry.roles.find((item) => item.key === 'admin');
    await Role.create({ ...role, active: true, registryVersion: registry.version, sourceChecksum: registry.source.checksum });
    assert.equal((await resolvePermission({ user: { _id: checker, role: 'Admin' }, moduleKey: 'purchase_orders', actionKey: 'approve' })).allowed, true);
    assert.equal((await resolvePermission({ user: { _id: checker, role: 'Unknown' }, moduleKey: 'purchase_orders', actionKey: 'approve' })).status, 403);
  });

  await t.test('real Admin HTTP assignment and concurrent Super Admin removal respect registry and safeguards', async () => {
    const registry = buildRegistryFromWorkbook();
    for (const key of ['engineer', 'coordinator', 'super_admin']) {
      const role = registry.roles.find((entry) => entry.key === key);
      await Role.create({ ...role, active: true, registryVersion: registry.version, sourceChecksum: registry.source.checksum });
    }
    const priorSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = 'isolated-admin-policy-test';
    const [admin, target, coordinator] = await User.create([
      { name: 'Policy Admin', email: 'policy-admin@example.test', password: 'test-password', phoneNum: '1', role: 'Admin' },
      { name: 'Policy Target', email: 'policy-target@example.test', password: 'test-password', phoneNum: '2', role: 'Engineer' },
      { name: 'Policy Coordinator', email: 'policy-coord@example.test', password: 'test-password', phoneNum: '3', role: 'Coordinator' },
    ]);
    const app = express(); app.use(express.json()); app.use('/api/users', require('../routes/users')); app.use('/api/auth', require('../routes/auth'));
    const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const adminToken = issueSessionToken(admin), targetToken = issueSessionToken(target), coordinatorToken = issueSessionToken(coordinator);
    const request = (method, endpoint, token, body) => fetch(`${base}${endpoint}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    try {
      const forged = await request('PUT', `/api/users/${target._id}`, coordinatorToken, { role: 'Super Admin', permissions: ['role_permission_settings:assign'], userId: String(admin._id) });
      assert.equal(forged.status, 403);
      assert.equal((await User.findById(target._id)).role, 'Engineer');
      assert.equal((await request('PUT', `/api/users/${admin._id}`, adminToken, { role: 'Super Admin' })).status, 403);
      // Canonical Manager is supported now, but a missing Role record must
      // fail closed until the registry-managed record exists.
      assert.equal((await request('PUT', `/api/users/${target._id}`, adminToken, { role: 'manager' })).status, 503);
      const managerRole = registry.roles.find((entry) => entry.key === 'manager');
      await Role.create({ ...managerRole, active: true, registryVersion: registry.version, sourceChecksum: registry.source.checksum });
      assert.equal((await request('PUT', `/api/users/${target._id}`, adminToken, { role: 'manager' })).status, 200);
      assert.equal((await request('PUT', `/api/users/${target._id}`, adminToken, { role: 'Super Admin' })).status, 200);
      let current = await User.findById(target._id);
      assert.equal(current.role, 'Super Admin'); assert.equal(current.sessionVersion, 2);
      assert.equal((await request('GET', '/api/auth/me', targetToken)).status, 401);
      assert.equal((await request('PUT', `/api/users/${target._id}`, adminToken, { name: 'Updated Super Admin' })).status, 200);
      current = await User.findById(target._id); assert.equal(current.name, 'Updated Super Admin');
      const others = await User.find({ role: 'Super Admin', userDeleted: { $ne: true }, isWork: { $ne: false }, _id: { $ne: target._id } });
      assert.equal(others.length, 1);
      const outcomes = await Promise.all([
        request('DELETE', `/api/users/${others[0]._id}`, adminToken),
        request('PUT', `/api/users/${target._id}`, adminToken, { role: 'Engineer' }),
      ]);
      assert.deepEqual(outcomes.map((result) => result.status).sort(), [200, 409]);
      assert.equal(await User.countDocuments({ role: 'Super Admin', userDeleted: { $ne: true }, isWork: { $ne: false } }), 1);
      const last = await User.findOne({ role: 'Super Admin', userDeleted: { $ne: true }, isWork: { $ne: false } });
      assert.equal((await request('PUT', `/api/users/${last._id}`, adminToken, { isWork: false })).status, 409);
      assert.equal((await request('DELETE', `/api/users/${last._id}`, adminToken)).status, 409);
      const created = await request('POST', '/api/users', adminToken, { name: 'Created Super', email: 'created-super@example.test', password: 'test-password', phoneNum: '9', role: 'Super Admin' });
      assert.equal(created.status, 201);
      const createdBody = await created.json();
      assert.equal(createdBody.data.role, 'Super Admin');
      assert.equal(createdBody.data.password, undefined);
      const injected = await request('POST', '/api/users', adminToken, { name: 'Forged Super', email: 'forged-super@example.test', password: 'test-password', phoneNum: '8', role: 'Super Admin', isAdmin: true });
      assert.equal(injected.status, 400);
      assert.equal(await User.exists({ email: 'forged-super@example.test' }), null);
    } finally {
      await new Promise((resolve) => server.close(resolve));
      if (priorSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = priorSecret;
    }
  });

  await t.test('mixed canonical and legacy Super Admin removals serialize and retain one active account', async () => {
    // This suite's outer guard verifies its disposable process, path and DB.
    await User.deleteMany({ role: { $in: ['Super Admin', 'super_admin'] } });
    const users = await User.create([
      { name: 'Mixed Legacy', email: 'mixed-legacy@example.test', password: 'test-password', phoneNum: '1', role: 'Super Admin' },
      { name: 'Mixed Canonical', email: 'mixed-canonical@example.test', password: 'test-password', phoneNum: '2', role: 'super_admin' },
      { name: 'Mixed Third', email: 'mixed-third@example.test', password: 'test-password', phoneNum: '3', role: 'super_admin' },
    ]);
    await User.collection.insertOne({ role: ['super_admin'], isWork: true, userDeleted: false, name: 'Malformed fixture' });
    const change = (id, type) => withSuperAdminRemovalGuard({ mutate: async (session) => {
      const account = await User.findById(id).session(session);
      await assertNotLastActiveSuperAdmin({ user: account, UserModel: User, session });
      if (type === 'delete') account.userDeleted = true;
      else if (type === 'deactivate') account.isWork = false;
      else account.role = 'Admin';
      await account.save({ session });
    } });
    const outcomes = await Promise.allSettled([change(users[0]._id, 'delete'), change(users[1]._id, 'deactivate'), change(users[2]._id, 'role')]);
    assert.equal(outcomes.filter((result) => result.status === 'fulfilled').length, 2);
    assert.equal(outcomes.filter((result) => result.status === 'rejected' && result.reason.status === 409).length, 1);
    assert.equal(await User.countDocuments({ role: { $in: ['Super Admin', 'super_admin'] }, $expr: { $eq: [{ $type: '$role' }, 'string'] }, userDeleted: { $ne: true }, isWork: { $ne: false } }), 1);
  });
});
