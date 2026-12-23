// Non-database tests: all controller model operations are explicitly stubbed.
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const scope = require('../services/resourceScopeService');
const leadAccess = require('../services/leadAccessService');
const Lead = require('../models/Lead');
const User = require('../models/User');
const Ticket = require('../models/Ticket');
const ActivityLog = require('../models/ActivityLog');
const PermissionRegistry = require('../models/PermissionRegistry');
const Role = require('../models/Role');
const { buildRegistryFromWorkbook } = require('../services/rbacRegistryService');
const leads = require('../controllers/leadController');
const tickets = require('../controllers/ticketController');
const reminders = require('../controllers/reminderController');
const logs = require('../controllers/logController');

const id = '65a000000000000000000001';
const other = '65a000000000000000000002';
const actor = (role, extra = {}) => ({ _id: id, role, name: 'Same Name', ...extra });
const response = () => {
  const state = { status: 200 };
  return { state, status(code) { state.status = code; return this; }, json(body) { state.body = body; return this; } };
};
const sorted = (value = []) => ({ sort: async () => value });

test('explicit role/resource policies do not grant actions or unscoped Manager access', () => {
  for (const role of ['Admin', 'Super Admin']) {
    assert.deepEqual(scope.scopeForResource(actor(role), 'lead', { includeDeleted: true }), {});
    assert.equal(scope.resolveScopePolicy(actor(role), 'lead').policy, 'company_wide');
  }
  assert.equal(scope.resolveScopePolicy(actor('manager'), 'lead').policy, 'company_wide');
  assert.equal(scope.resolveScopePolicy(actor('manager'), 'reminder').allowed, false);
  assert.equal(User.schema.path('role').enumValues.includes('manager'), true);
  assert.equal(require('../services/roleAvailabilityService').isAssignableRole('manager'), true);
  assert.equal(scope.resolveScopePolicy(actor('sales_manager'), 'lead').policy, 'sales_lead');
  assert.equal(require('../services/roleAvailabilityService').isAssignableRole('sales_manager'), true);
  assert.deepEqual(scope.scopeForResource(actor('toString'), 'lead'), { _id: { $in: [] } });
  assert.equal(scope.resolveScopePolicy(actor('Coordinator'), 'finance').allowed, false);
});

test('ownership uses only valid authenticated ObjectIds, never names or hierarchy', () => {
  const coordinator = scope.scopeForResource(actor('Coordinator'), 'lead');
  const engineer = scope.scopeForResource(actor('Engineer'), 'lead');
  assert.equal(String(coordinator.coordinator_id), id);
  assert.equal(String(engineer.engineer_id), id);
  assert.equal(coordinator.engineer_id, undefined);
  assert.equal(engineer.coordinator_id, undefined);
  assert.ok(coordinator.coordinator_id instanceof mongoose.Types.ObjectId);
  for (const bad of [null, actor('Coordinator', { _id: 'Same Name' }), actor('Coordinator', { isWork: false }), actor('Coordinator', { userDeleted: true })]) {
    assert.deepEqual(scope.scopeForResource(bad, 'lead'), { _id: { $in: [] } });
  }
  assert.equal(JSON.stringify(coordinator).includes('Same Name'), false);
  assert.equal(JSON.stringify(coordinator).includes('createdBy'), false);
  assert.equal(JSON.stringify(engineer).includes('assignedTo'), false);
});

test('filters, object lookups and aggregate stages intersect the identical scope', async () => {
  const user = actor('Coordinator');
  const forged = { coordinator_id: new mongoose.Types.ObjectId(other) };
  const query = scope.scopedQuery(user, 'lead', forged);
  assert.equal(String(query.$and[0].coordinator_id), id);
  assert.equal(String(query.$and[1].coordinator_id), other);
  const objectQuery = leadAccess.byIdWithinScope(other, user);
  assert.equal(String(objectQuery.$and[1].coordinator_id), id);
  let seen;
  const missing = await scope.findRelated({ findOne: async (filter) => { seen = filter; return null; } }, user, 'lead', other);
  assert.equal(missing, null);
  assert.deepEqual(seen, objectQuery);
  assert.deepEqual(scope.scopedIdQuery(user, 'lead', 'invalid').$and[0]._id, { $in: [] });
  const pipeline = scope.scopeAggregation(user, 'lead', [{ $group: { _id: '$status' } }]);
  assert.equal(String(pipeline[0].$match.coordinator_id), id);
  assert.ok(pipeline[1].$group);
});

test('Lead lists, deleted lists and task counts use scoped query before filters or aggregation', async (t) => {
  let query;
  t.mock.method(Lead, 'find', (q) => { query = q; return sorted(); });
  const req = { user: actor('Coordinator'), params: { company: 'Acme' } };
  await leads.getLeads(req, response());
  assert.equal(String(query.coordinator_id), id);
  await leads.getdeletedLeads(req, response());
  assert.equal(String(query.$and[0].coordinator_id), id);
  assert.equal(query.$and[1].status, 'deleted');
  await leads.getCompanyDetail(req, response());
  assert.equal(String(query.$and[0].coordinator_id), id);
  t.mock.method(User, 'find', () => ({ select: async () => [] }));
  let stages;
  t.mock.method(Lead, 'aggregate', async (p) => { stages = p; return []; });
  await leads.getEngineersWithTaskCount(req, response());
  assert.equal(String(stages[0].$match.coordinator_id), id);
});

test('new assignment requires non-deleted working Engineer; missing target cannot mutate lead', async (t) => {
  let saved = false; let engineerQuery;
  const record = { status: 'Yet to Start', engineer_id: other, save: async () => { saved = true; } };
  t.mock.method(mongoose, 'startSession', async () => ({ withTransaction: async (fn) => fn(), endSession: async () => {} }));
  t.mock.method(Lead, 'findOne', () => ({ session: async () => record }));
  t.mock.method(User, 'findOneAndUpdate', async (q) => { engineerQuery = q; return null; });
  const res = response();
  await leads.updateAssignedTo({ user: actor('Admin'), params: { id }, body: { engineer_id: other, assignedTo: 'forged' } }, res);
  assert.equal(res.state.status, 404);
  assert.deepEqual(engineerQuery.role.$in, ['Engineer', 'engineer']);
  assert.equal(engineerQuery.isWork, true);
  assert.equal(engineerQuery.userDeleted, false);
  assert.equal(record.engineer_id, other);
  assert.equal(saved, false);
});

test('assignment selects working Engineer, preserves historical assignments and ignores display-name forgery', async (t) => {
  const record = { _id: id, name: 'Lead', status: 'Work In Progress', engineer_id: other, save: async () => {} };
  let target = { _id: other, name: 'Verified Engineer', role: 'Engineer', userDeleted: false, isWork: false };
  t.mock.method(mongoose, 'startSession', async () => ({ withTransaction: async (fn) => fn(), endSession: async () => {} }));
  t.mock.method(Lead, 'findOne', () => ({ session: async () => record }));
  t.mock.method(User, 'findOneAndUpdate', async (q) => q.role.$in.includes(target.role) && target.userDeleted === q.userDeleted && target.isWork === q.isWork ? target : null);
  t.mock.method(ActivityLog, 'create', async () => ({}));
  const req = { user: actor('Admin'), params: { id }, body: { engineer_id: other, assignedTo: 'Forged' } };
  const inactive = response();
  await leads.updateAssignedTo(req, inactive);
  assert.equal(inactive.state.status, 404);
  assert.equal(record.engineer_id, other, 'pre-existing assignment is not cleared');
  target = { ...target, isWork: true, userDeleted: true };
  const deleted = response(); await leads.updateAssignedTo(req, deleted);
  assert.equal(deleted.state.status, 404);
  target = { ...target, userDeleted: false };
  const active = response(); await leads.updateAssignedTo(req, active);
  assert.equal(active.state.status, 200);
  assert.equal(record.assignedTo, 'Verified Engineer');
});

test('Lead creation checks assignment target eligibility before writes', async (t) => {
  let lookup;
  t.mock.method(mongoose, 'startSession', async () => ({ withTransaction: async (fn) => fn(), endSession: async () => {} }));
  t.mock.method(User, 'findOneAndUpdate', async (q) => { lookup = q; return null; });
  let writes = 0;
  t.mock.method(Lead, 'create', async () => { writes++; });
  const res = response();
  await leads.createLead({ user: actor('Coordinator'), body: {
    firstName: 'A', lastName: 'B', company: 'C', email: 'a@example.test', phone: '1',
    country: 'IN', state: 'S', city: 'C', address: 'A', engineer_id: other,
  } }, res);
  assert.equal(res.state.status, 404);
  assert.equal(lookup.isWork, true);
  assert.equal(lookup.userDeleted, false);
  assert.equal(writes, 0);
});

test('ticket list and object update preserve creator scope and indistinguishable 404', async (t) => {
  let query;
  t.mock.method(Ticket, 'find', (q) => { query = q; return { populate: () => sorted() }; });
  await tickets.getAllTickets({ user: actor('Engineer') }, response());
  assert.equal(String(query.user), id);
  t.mock.method(Ticket, 'findOneAndUpdate', (q) => { query = q; return { populate: async () => null }; });
  const res = response();
  await tickets.updateTicketStatus({ user: actor('Engineer'), params: { id: other }, body: { status: 'closed', user: other } }, res);
  assert.equal(String(query.$and[1].user), id);
  assert.equal(res.state.status, 404);
});

test('Lead-linked reminder checks exact workbook permission and scoped related record', async (t) => {
  const registry = { ...buildRegistryFromWorkbook(), active: true };
  t.mock.method(PermissionRegistry, 'findOne', async () => registry);
  t.mock.method(Role, 'findOne', async ({ key }) => ({ ...registry.roles.find((r) => r.key === key), active: true, registryVersion: registry.version, sourceChecksum: registry.source.checksum }));
  let query;
  t.mock.method(Lead, 'findOne', (q) => { query = q; return { select: async () => null }; });
  const res = response();
  await reminders.addReminder({ user: actor('Coordinator'), body: { title: 'Test', date: '2026-12-01', leadId: other, userId: other } }, res);
  assert.equal(res.state.status, 404);
  assert.equal(String(query.$and[0]._id), other);
  assert.equal(String(query.$and[1].coordinator_id), id);
});

test('activity logs use scoped database lookups and propagate registry failure', async (t) => {
  const registry = { ...buildRegistryFromWorkbook(), active: true };
  let available = true; let pipeline;
  t.mock.method(PermissionRegistry, 'findOne', async () => available ? registry : null);
  t.mock.method(Role, 'findOne', async ({ key }) => ({ ...registry.roles.find((r) => r.key === key), active: true, registryVersion: registry.version, sourceChecksum: registry.source.checksum }));
  t.mock.method(ActivityLog, 'aggregate', async (p) => { pipeline = p; return []; });
  const ok = response();
  await logs.getLogs({ user: actor('Coordinator') }, ok);
  assert.equal(ok.state.status, 200);
  assert.equal(String(pipeline[0].$lookup.pipeline[0].$match.coordinator_id), id);
  available = false;
  const unavailable = response();
  await logs.getLogs({ user: actor('Coordinator') }, unavailable);
  assert.equal(unavailable.state.status, 503);
});
