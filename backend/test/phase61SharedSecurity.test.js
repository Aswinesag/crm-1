// Isolated unit tests: model methods are stubbed; no MongoDB connection.
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { PassThrough } = require('node:stream');
const ExcelJS = require('exceljs');
const Lead = require('../models/Lead');
const User = require('../models/User');
const Ticket = require('../models/Ticket');
const Reminder = require('../models/Reminder');
const PermissionRegistry = require('../models/PermissionRegistry');
const Role = require('../models/Role');
const { buildRegistryFromWorkbook } = require('../services/rbacRegistryService');
const scope = require('../services/resourceScopeService');
const reports = require('../controllers/reportController');
const reminders = require('../controllers/reminderController');
const tickets = require('../controllers/ticketController');
const users = require('../controllers/userController');
const { requireCompanySourceScopes } = require('../middleware/requireCompanySourceScopes');

const id = new mongoose.Types.ObjectId('65a000000000000000000001');
const other = new mongoose.Types.ObjectId('65a000000000000000000002');
const actor = (role) => ({ _id: id, role, isWork: true, userDeleted: false });
const response = () => { const state = { status: 200 }; return { state, status(v) { state.status = v; return this; }, json(v) { state.body = v; return this; } }; };
const stream = () => { const res = new PassThrough(); const chunks = []; res.on('data', (chunk) => chunks.push(chunk)); res.setHeader = () => {}; return { res, chunks }; };

test('legacy and canonical scoped roles require scalar ObjectId ownership across resources', () => {
  for (const [role, field] of [['Coordinator', 'coordinator_id'], ['coordinator', 'coordinator_id'], ['Engineer', 'engineer_id'], ['engineer', 'engineer_id']]) {
    for (const [resource, owner] of [['lead', field], ['ticket', 'user'], ['reminder', 'userId'], ['activity_log', 'userId']]) {
      const query = scope.scopeForResource(actor(role), resource);
      assert.equal(String(query[owner]), String(id));
      assert.deepEqual(query.$expr, { $eq: [{ $type: `$${owner}` }, 'objectId'] });
      const combined = scope.scopedQuery(actor(role), resource, { [owner]: other });
      assert.equal(String(combined.$and[0][owner]), String(id));
      assert.equal(String(combined.$and[1][owner]), String(other));
    }
  }
  for (const role of ['Admin', 'admin', 'Super Admin', 'super_admin']) assert.deepEqual(scope.scopeForResource(actor(role), 'ticket'), {});
  assert.deepEqual(scope.scopeForResource({ ...actor('Coordinator'), _id: [id] }, 'lead'), { _id: { $in: [] } });
});

test('report preview and exports enforce own directory and fixed Lead field allowlist', async (t) => {
  const leadQueries = []; const userQueries = []; const projections = [];
  const userRecord = { _id: id, name: 'Own', role: 'Coordinator' };
  const lead = { _id: other, name: 'Visible', email: 'x@example.test', company: 'Example', status: 'Converted', createdAt: new Date('2026-01-01'), coordinator_id: id, price: 777, quoteMessage: 'SECRET_QUOTE', notes: ['SECRET_NOTE'] };
  t.mock.method(User, 'find', (q) => { userQueries.push(q); return { select: () => ({ lean: async () => [userRecord] }) }; });
  t.mock.method(Lead, 'find', (q) => { leadQueries.push(q); return { select: (p) => { projections.push(p); return { sort: () => ({ lean: async () => [lead] }) }; } }; });
  for (const role of ['Coordinator', 'coordinator', 'Engineer', 'engineer', 'Admin', 'admin', 'Super Admin', 'super_admin']) {
    const req = { user: actor(role), body: { sortBy: 'name' } };
    const preview = response(); await reports.getReportPreview(req, preview);
    assert.equal(preview.state.status, 200);
    assert.equal(preview.state.body.data.individualLeads[0].price, undefined);
    assert.equal(preview.state.body.data.individualLeads[0].quoteMessage, undefined);
    assert.equal(preview.state.body.data.individualLeads[0].coordinator_id, undefined);
    assert.equal(projections.at(-1).includes('price'), false);
    if (['Admin', 'admin', 'Super Admin', 'super_admin'].includes(role)) assert.equal(userQueries.at(-1).$and, undefined);
    else assert.equal(String(userQueries.at(-1).$and[0]._id), String(id));
  }
  const forged = response();
  const before = leadQueries.length;
  await reports.getReportPreview({ user: actor('Coordinator'), body: { fields: ['price'], projection: { notes: 1 } } }, forged);
  assert.equal(forged.state.status, 400); assert.equal(leadQueries.length, before);
  const req = { user: actor('Coordinator'), body: {} };
  const pdf = stream(); await reports.generatePDFReport(req, pdf.res);
  const xlsx = stream(); await reports.generateExcelReport(req, xlsx.res);
  const book = new ExcelJS.Workbook(); await book.xlsx.load(Buffer.concat(xlsx.chunks));
  const content = JSON.stringify(book.model);
  assert.equal(content.includes('SECRET_QUOTE'), false); assert.equal(content.includes('SECRET_NOTE'), false);
  assert.ok(leadQueries.every((query) => query.$and.length > 0));
});

test('report fails closed for unavailable scope before querying any directory or Leads', async (t) => {
  let queried = false;
  t.mock.method(User, 'find', () => { queried = true; throw new Error('must not query'); });
  const res = response(); await reports.getReportPreview({ user: actor('unrecognized_role'), body: {} }, res);
  assert.equal(res.state.status, 400); assert.equal(queried, false);
});

test('reminder pipeline retains database-side scoped joins and rejects malformed link types', async (t) => {
  const registry = { ...buildRegistryFromWorkbook(), active: true }; let stages;
  t.mock.method(PermissionRegistry, 'findOne', async () => registry);
  t.mock.method(Role, 'findOne', async ({ key }) => ({ ...registry.roles.find((r) => r.key === key), active: true, registryVersion: registry.version, sourceChecksum: registry.source.checksum }));
  t.mock.method(Reminder, 'exists', async () => true);
  t.mock.method(Reminder, 'aggregate', async (pipeline) => { stages = pipeline; return []; });
  const res = response(); await reminders.getReminders({ user: actor('Coordinator') }, res);
  assert.equal(res.state.status, 200);
  assert.equal(String(stages[0].$match.userId), String(id));
  assert.deepEqual(stages[0].$match.$expr, { $eq: [{ $type: '$userId' }, 'objectId'] });
  const match = stages.find((stage) => stage.$match?.$expr?.$or).$match.$expr.$or;
  assert.deepEqual(match[0], { $in: [{ $type: '$leadId' }, ['missing', 'null']] });
  assert.deepEqual(match[1].$and[0], { $eq: [{ $type: '$leadId' }, 'objectId'] });
  assert.ok(stages.find((stage) => stage.$lookup));
});

test('ticket counts use own scalar owner predicate for every supported role', async (t) => {
  let query; t.mock.method(Ticket, 'countDocuments', async (q) => { query = q; return 0; });
  for (const role of ['Coordinator', 'coordinator', 'Engineer', 'engineer', 'Admin', 'admin', 'Super Admin', 'super_admin']) {
    const res = response(); await tickets.getTicketCount({ user: actor(role) }, res);
    assert.equal(res.state.status, 200); assert.equal(String(query.user), String(id));
    assert.deepEqual(query.$expr, { $eq: [{ $type: '$user' }, 'objectId'] });
  }
});

test('user administration lists are scoped and use separate minimal versus admin projections', async (t) => {
  let query; let projection; let reads = 0;
  t.mock.method(User, 'find', (q) => { reads++; query = q; return { select: async (p) => { projection = p; return []; } }; });
  for (const role of ['Coordinator', 'coordinator', 'Engineer', 'engineer', 'Admin', 'admin', 'Super Admin', 'super_admin']) {
    for (const [controller, deleted] of [[users.getAllUsers, false], [users.getDeletedUsers, true]]) {
      const res = response(); await controller({ user: actor(role), query: { userId: String(other), role: 'Admin' } }, res);
      assert.equal(res.state.status, 200); assert.equal(query.$and[1].userDeleted, deleted);
      if (['Admin', 'admin', 'Super Admin', 'super_admin'].includes(role)) {
        assert.deepEqual(query.$and[0], {}); assert.ok(projection.includes('phoneNum'));
      } else {
        assert.equal(String(query.$and[0]._id), String(id)); assert.equal(projection, 'name role');
      }
      assert.equal(projection.includes('sessionVersion'), false);
      assert.equal(projection.includes('password'), false);
    }
  }
  const before = reads; const bounded = response();
  await users.getAllUsers({ user: actor('sales_manager') }, bounded);
  assert.equal(bounded.state.status, 200); assert.equal(reads, before + 1);
  assert.equal(String(query.$and[0]._id), String(id)); assert.equal(projection, 'name role');
});

test('whole-collection dashboard guards require an explicit company policy for each source', () => {
  const guard = requireCompanySourceScopes('inventory', 'warehouse', 'user_directory');
  for (const role of ['Admin', 'admin', 'Super Admin', 'super_admin']) {
    let passed = false; guard({ user: actor(role) }, response(), () => { passed = true; }); assert.equal(passed, true);
  }
  for (const role of ['Coordinator', 'coordinator', 'Engineer', 'engineer', 'manager', 'sales_manager', 'unknown']) {
    const res = response(); let passed = false;
    guard({ user: actor(role) }, res, () => { passed = true; });
    assert.equal(passed, false); assert.equal(res.state.status, 403);
  }
  const missing = response(); requireCompanySourceScopes('inventory', 'unknown')({ user: actor('Admin') }, missing, () => assert.fail('must deny unknown source'));
  assert.equal(missing.state.status, 403);
});
