// Unit tests only: model operations are stubbed. No database is contacted.
const test = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const mongoose = require('mongoose');
const scope = require('../services/resourceScopeService');
const availability = require('../services/roleAvailabilityService');
const Lead = require('../models/Lead');
const Ticket = require('../models/Ticket');
const User = require('../models/User');
const leads = require('../controllers/leadController');
const tickets = require('../controllers/ticketController');
const reports = require('../controllers/reportController');

const first = new mongoose.Types.ObjectId('65a000000000000000000001');
const second = new mongoose.Types.ObjectId('65a000000000000000000002');
const actor = (role, id = first) => ({ _id: id, role, isWork: true, userDeleted: false, name: 'Same Name' });
const response = () => {
  const state = { status: 200 };
  return { state, status(value) { state.status = value; return this; }, json(body) { state.body = body; return this; } };
};

// Checks the structural guarantees of the generated predicate, not MongoDB's
// query engine. In particular MongoDB type and array semantics need DB tests.
const assertSalesScope = (predicate) => {
  assert.equal(predicate.$or.length, 2);
  for (const [index, field] of ['coordinator_id', 'engineer_id'].entries()) {
    assert.equal(String(predicate.$or[index][field]), String(first));
    assert.deepEqual(predicate.$or[index].$expr, { $eq: [{ $type: `$${field}` }, 'objectId'] });
  }
  assert.equal(JSON.stringify(predicate).includes('Same Name'), false);
  assert.equal(JSON.stringify(predicate).includes('createdBy'), false);
  assert.equal(JSON.stringify(predicate).includes('assignedTo'), false);
};

// A deliberately small test evaluator for just the predicate operators used
// here. It is not a substitute for exercising the query against MongoDB.
const matches = (doc, predicate) => Object.entries(predicate).every(([key, value]) => {
  if (key === '$and') return value.every((part) => matches(doc, part));
  if (key === '$or') return value.some((part) => matches(doc, part));
  if (key === '$expr') {
    const field = value.$eq[0].$type.slice(1);
    return doc[field] instanceof mongoose.Types.ObjectId && value.$eq[1] === 'objectId';
  }
  if (value && typeof value === 'object' && '$ne' in value) return doc[key] !== value.$ne;
  if (value && typeof value === 'object' && '$in' in value) return value.$in.includes(doc[key]);
  if (Array.isArray(doc[key])) return doc[key].some((entry) => String(entry) === String(value));
  return doc[key] != null && String(doc[key]) === String(value);
});

test('sales scope uses authenticated creator or explicit ObjectId assignment', () => {
  for (const role of ['sales_manager', 'sales_executive']) {
    const user = actor(role);
    assertSalesScope(scope.scopeForResource(user, 'lead'));
    assert.equal(availability.isRuntimeRoleSupported(role), true);
    assert.equal(availability.isAssignableRole(role), true);
    assert.equal(String(scope.scopeForResource(user, 'ticket').user), String(first));
    assert.deepEqual(scope.scopeForResource(user, 'lead', { includeDeleted: true }).status, undefined);
    for (const invalid of [null, '', 'not-an-id']) {
      assert.deepEqual(scope.scopeForResource(actor(role, invalid), 'lead'), { _id: { $in: [] } });
    }
    assert.deepEqual(scope.scopeForResource({ ...user, isWork: false }, 'lead'), { _id: { $in: [] } });
  }
});

test('own and assigned sales Leads match while unrelated and malformed ownership fail closed in fixture predicates', () => {
  for (const role of ['sales_manager', 'sales_executive']) {
    const predicate = scope.scopeForResource(actor(role), 'lead');
    assert.equal(matches({ coordinator_id: first, status: 'Converted' }, predicate), true);
    assert.equal(matches({ engineer_id: first, status: 'Converted' }, predicate), true);
    assert.equal(matches({ coordinator_id: second, engineer_id: second, status: 'Converted' }, predicate), false);
    for (const malformed of [undefined, null, String(first), [first]]) {
      assert.equal(matches({ coordinator_id: malformed, status: 'Converted', createdBy: 'Same Name' }, predicate), false);
      assert.equal(matches({ engineer_id: malformed, status: 'Converted', assignedTo: 'Same Name' }, predicate), false);
    }
    assert.equal(matches({ coordinator_id: first, status: 'deleted' }, predicate), false);
    assert.equal(matches({ coordinator_id: first, status: 'Converted' }, scope.scopedQuery(actor(role), 'lead', { coordinator_id: second })), false);
  }
});

test('forged filters, ID lookups, related records and aggregate stages cannot replace sales scope', async () => {
  const user = actor('sales_manager');
  const forged = { coordinator_id: second };
  const query = scope.scopedQuery(user, 'lead', forged);
  assertSalesScope(query.$and[0]);
  assert.equal(query.$and[1], forged);
  const object = scope.scopedIdQuery(user, 'lead', second);
  assert.equal(String(object.$and[0]._id), String(second));
  assertSalesScope(object.$and[1]);
  let lookup;
  await scope.findRelated({ findOne: async (filter) => { lookup = filter; return null; } }, user, 'lead', second);
  assert.deepEqual(lookup, object);
  const pipeline = scope.scopeAggregation(user, 'lead', [{ $match: forged }, { $count: 'total' }, { $limit: 1 }]);
  assertSalesScope(pipeline[0].$match);
  assert.equal(pipeline[1].$match, forged);
});

test('sales Lead list, company, deleted and object update use the same scoped predicate', async (t) => {
  let query;
  t.mock.method(Lead, 'find', (filter) => { query = filter; return { sort: async () => [] }; });
  t.mock.method(Lead, 'findOne', async (filter) => { query = filter; return null; });
  const req = { user: actor('sales_executive'), params: { id: second, company: 'Other' }, body: { coordinator_id: second } };
  await leads.getLeads(req, response()); assertSalesScope(query);
  await leads.getCompanyDetail(req, response()); assertSalesScope(query.$and[0]);
  await leads.getdeletedLeads(req, response()); assertSalesScope(query.$and[0]);
  const denied = response(); await leads.updateLead(req, denied);
  assert.equal(denied.state.status, 404); assertSalesScope(query.$and[1]);
});

test('sales report preview, PDF and Excel query Leads with the same scope before output', async (t) => {
  const seen = [];
  const userQueries = [];
  t.mock.method(User, 'find', (query) => { userQueries.push(query); return { select: () => ({ lean: async () => [] }) }; });
  t.mock.method(Lead, 'find', (filter) => { seen.push(filter); return { select: () => ({ sort: () => ({ lean: async () => [] }) }) }; });
  const req = { user: actor('sales_manager'), body: { searchTerm: 'other' } };
  await reports.getReportPreview(req, response());
  const stream = () => { const res = new PassThrough(); res.setHeader = () => {}; res.resume(); return res; };
  await reports.generatePDFReport(req, stream());
  await reports.generateExcelReport(req, stream());
  assert.equal(seen.length, 3);
  for (const query of seen) { assertSalesScope(query.$and[0]); assert.ok(query.$or); }
  for (const query of userQueries) assert.equal(String(query.$and[0]._id), String(first));
  const forged = response();
  await reports.getReportPreview({ ...req, body: { selectedUser: String(second) } }, forged);
  assert.equal(forged.state.status, 400);
  assert.equal(String(userQueries.at(-1).$and[0]._id), String(first));
  assert.equal(userQueries.at(-1)._id, String(second));
});

test('support ticket list, count and updates use creator or assigned agent ObjectIds', async (t) => {
  const user = actor('ticket_support_product_developer');
  assert.equal(availability.isRuntimeRoleSupported(user.role), true);
  assert.equal(availability.isAssignableRole(user.role), true);
  const predicate = scope.scopeForResource(user, 'ticket');
  assert.equal(matches({ user: first }, predicate), true);
  assert.equal(matches({ user: second, assignedAgent: first }, predicate), true);
  assert.equal(matches({ user: second }, predicate), false);
  for (const bad of [undefined, null, String(first), [first]]) assert.equal(matches({ user: bad }, predicate), false);
  assertSalesScope(scope.scopeForResource(user, 'lead'));
  let query;
  const verify = (q) => {
    assert.equal(String(q.$or[0].user), String(first));
    assert.equal(String(q.$or[1].assignedAgent), String(first));
    assert.deepEqual(q.$or[0].$expr, { $eq: [{ $type: '$user' }, 'objectId'] });
    assert.deepEqual(q.$or[1].$expr, { $eq: [{ $type: '$assignedAgent' }, 'objectId'] });
  };
  t.mock.method(Ticket, 'find', (q) => { query = q; return { populate: () => ({ sort: async () => [] }) }; });
  t.mock.method(Ticket, 'countDocuments', async (q) => { query = q; return 0; });
  t.mock.method(Ticket, 'findOneAndUpdate', (q) => { query = q; return { populate: async () => null }; });
  await tickets.getAllTickets({ user }, response()); verify(query);
  await tickets.getTicketCount({ user }, response()); verify(query);
  const denied = response();
  await tickets.updateTicketStatus({ user, params: { id: second }, body: { status: 'closed', user: second } }, denied);
  assert.equal(denied.state.status, 404); verify(query.$and[1]);
  assert.deepEqual(scope.scopeForResource(actor(user.role, 'bad-id'), 'ticket'), { _id: { $in: [] } });
});
