const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const express = require('express');
const http = require('http');
const User = require('../models/User');
const Role = require('../models/Role');
const PermissionRegistry = require('../models/PermissionRegistry');
const { buildRegistryFromWorkbook } = require('../services/rbacRegistryService');
const { issueSessionToken } = require('../utils/authSession');
const purchaseOrderRoutes = require('../routes/purchaseOrderRoutes');
const PurchaseOrder = require('../models/PurchaseOrder');
const PurchaseRequisition = require('../models/PurchaseRequisition');
const poController = require('../controllers/purchaseOrder/purchaseOrderController');
const prController = require('../controllers/purchaseRequisition/purchaseRequisitionController');
const PurchaseBill = require('../models/PurchaseBill');
const billService = require('../services/purchaseBillService');
const { createNoSelfApproval } = require('../middleware/authorizeWorkflow');

const response = () => ({ code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });

test('requisition approval and rejection use both persisted creator and submitter', async () => {
  const original = PurchaseRequisition.findById;
  const creator = new mongoose.Types.ObjectId(), submitter = new mongoose.Types.ObjectId(), checker = new mongoose.Types.ObjectId();
  let saved = 0;
  const record = { status: 'PENDING', requestedBy: creator, submittedBy: submitter, async save() { saved++; } };
  PurchaseRequisition.findById = async () => record;
  try {
    for (const actor of [creator, submitter]) {
      const res = response();
      await prController.updatePurchaseRequisitionStatus({ params: { id: 'id' }, user: { _id: actor }, body: { status: 'APPROVED', requestedBy: checker, submittedBy: checker } }, res);
      assert.equal(res.code, 403); assert.equal(saved, 0);
    }
    record.submittedBy = null;
    const missing = response();
    await prController.updatePurchaseRequisitionStatus({ params: { id: 'id' }, user: { _id: checker }, body: { status: 'REJECTED' } }, missing);
    assert.equal(missing.code, 409); assert.equal(saved, 0);
    record.submittedBy = submitter;
    const allowed = response();
    await prController.updatePurchaseRequisitionStatus({ params: { id: 'id' }, user: { _id: checker }, body: { status: 'APPROVED', approvedBy: creator } }, allowed);
    assert.equal(allowed.code, 200); assert.equal(String(record.approvedBy), String(checker)); assert.equal(saved, 1);
    const duplicate = response();
    await prController.updatePurchaseRequisitionStatus({ params: { id: 'id' }, user: { _id: checker }, body: { status: 'APPROVED' } }, duplicate);
    assert.equal(duplicate.code, 409); assert.equal(saved, 1);
  } finally { PurchaseRequisition.findById = original; }
});

test('Purchase Order approval checks persisted creator and performs a conditional versioned transition', async () => {
  const oldFind = PurchaseOrder.findById, oldUpdate = PurchaseOrder.findOneAndUpdate;
  const creator = new mongoose.Types.ObjectId(), checker = new mongoose.Types.ObjectId(), id = new mongoose.Types.ObjectId();
  const state = { _id: id, status: 'DRAFT', createdBy: creator, __v: 0 };
  PurchaseOrder.findById = () => ({ select: async () => ({ ...state }) });
  PurchaseOrder.findOneAndUpdate = async (filter, update) => {
    if (filter.status !== state.status || filter.__v !== state.__v) return null;
    Object.assign(state, update.$set); state.__v++; return { ...state };
  };
  try {
    const self = response();
    await poController.updatePOStatus({ params: { id }, user: { _id: creator }, body: { status: 'APPROVED', createdBy: checker } }, self);
    assert.equal(self.code, 403); assert.equal(state.status, 'DRAFT');
    const results = [response(), response()];
    await Promise.all(results.map((res) => poController.updatePOStatus({ params: { id }, user: { _id: checker }, body: { status: 'APPROVED', approvedBy: creator } }, res)));
    assert.deepEqual(results.map((res) => res.code).sort(), [200, 409]);
    assert.equal(String(state.approvedBy), String(checker));
  } finally { PurchaseOrder.findById = oldFind; PurchaseOrder.findOneAndUpdate = oldUpdate; }
});

test('missing ownership fails closed in the early route guard', async () => {
  const guard = createNoSelfApproval({ Model: { findById: () => ({ select: async () => ({ requestedBy: null }) }) }, actorField: 'requestedBy' });
  const res = response(); let next = false;
  await guard({ params: { id: 'id' }, user: { _id: new mongoose.Types.ObjectId() } }, res, () => { next = true; });
  assert.equal(res.code, 409); assert.equal(next, false);
});

test('supplier-bill service rejects creator, submitter and missing ownership before mutations', async () => {
  const startSession = mongoose.startSession, find = PurchaseBill.findById, update = PurchaseOrder.updateOne;
  const creator = new mongoose.Types.ObjectId(), submitter = new mongoose.Types.ObjectId(), checker = new mongoose.Types.ObjectId();
  const bill = { status: 'SUBMITTED', createdBy: creator, submittedBy: submitter };
  let writes = 0;
  mongoose.startSession = async () => ({ withTransaction: async (fn) => fn(), endSession: async () => {} });
  PurchaseBill.findById = () => ({ session: async () => bill });
  PurchaseOrder.updateOne = async () => { writes++; };
  try {
    await assert.rejects(billService.approve('id', creator), (error) => error.statusCode === 403);
    await assert.rejects(billService.approveException('id', submitter, 'reason'), (error) => error.statusCode === 403);
    await assert.rejects(billService.reject('id', submitter, 'reason'), (error) => error.statusCode === 403);
    bill.submittedBy = null;
    await assert.rejects(billService.approve('id', checker), (error) => error.statusCode === 409);
    assert.equal(writes, 0);
  } finally { mongoose.startSession = startSession; PurchaseBill.findById = find; PurchaseOrder.updateOne = update; }
});

test('actual Purchase Order route enforces authentication, workbook permission, and maker-checker before mutation', async () => {
  const original = { user: User.findById, registry: PermissionRegistry.findOne, role: Role.findOne, order: PurchaseOrder.findById, update: PurchaseOrder.findOneAndUpdate, secret: process.env.JWT_SECRET };
  const maker = new mongoose.Types.ObjectId(), checker = new mongoose.Types.ObjectId(), id = new mongoose.Types.ObjectId();
  const registry = { ...buildRegistryFromWorkbook(), active: true };
  let activeUser = { _id: checker, role: 'Admin', isWork: true }, writes = 0;
  const record = { _id: id, createdBy: maker, status: 'DRAFT', __v: 0 };
  process.env.JWT_SECRET = 'test-maker-checker-secret';
  User.findById = () => ({ select: async () => activeUser });
  PermissionRegistry.findOne = async () => registry;
  Role.findOne = async ({ key }) => ({ ...registry.roles.find((entry) => entry.key === key), active: true, registryVersion: registry.version, sourceChecksum: registry.source.checksum });
  PurchaseOrder.findById = () => ({ select: async () => ({ ...record }) });
  PurchaseOrder.findOneAndUpdate = async (filter, update) => { writes++; return { ...record, ...update.$set }; };
  const app = express(); app.use(express.json()); app.use('/orders', purchaseOrderRoutes);
  const server = await new Promise((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  const request = (token) => new Promise((resolve, reject) => {
    const body = JSON.stringify({ status: 'APPROVED', createdBy: checker });
    const req = http.request({ hostname: '127.0.0.1', port: server.address().port, path: `/orders/${id}/status`, method: 'PUT', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), ...(token ? { authorization: `Bearer ${token}` } : {}) } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject); req.end(body);
  });
  try {
    assert.equal(await request(), 401);
    activeUser = { _id: checker, role: 'Engineer', isWork: true };
    assert.equal(await request(issueSessionToken(activeUser)), 403); assert.equal(writes, 0);
    activeUser = { _id: maker, role: 'Admin', isWork: true };
    assert.equal(await request(issueSessionToken(activeUser)), 403); assert.equal(writes, 0);
    activeUser = { _id: checker, role: 'Admin', isWork: true };
    assert.equal(await request(issueSessionToken(activeUser)), 200); assert.equal(writes, 1);
  } finally {
    await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
    User.findById = original.user; PermissionRegistry.findOne = original.registry; Role.findOne = original.role; PurchaseOrder.findById = original.order; PurchaseOrder.findOneAndUpdate = original.update;
    if (original.secret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = original.secret;
  }
});
require('./helpers/mockEmptyPermissionConfiguration');
