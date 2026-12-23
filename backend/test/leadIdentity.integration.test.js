const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const mongoose = require('mongoose');
const XLSX = require('xlsx');
const zlib = require('node:zlib');
const User = require('../models/User');
const Lead = require('../models/Lead');
const ActivityLog = require('../models/ActivityLog');
const Reminder = require('../models/Reminder');
const Role = require('../models/Role');
const PermissionRegistry = require('../models/PermissionRegistry');
const { buildRegistryFromWorkbook } = require('../services/rbacRegistryService');
const { issueSessionToken } = require('../utils/authSession');
const { scopeFor, byIdWithinScope } = require('../services/leadAccessService');

test('invalid actors and unknown roles receive an impossible Lead scope', () => {
  for (const actor of [null, { _id: 'invalid', role: 'Admin' }, { _id: new mongoose.Types.ObjectId(), role: 'unknown' }]) {
    assert.deepEqual(scopeFor(actor)._id, { $in: [] });
  }
  assert.deepEqual(byIdWithinScope('invalid', { _id: new mongoose.Types.ObjectId(), role: 'Coordinator' }).$and[0]._id, { $in: [] });
});

// DESTRUCTIVE cleanup: this test only accepts a verified dedicated test server.
const uri = process.env.LEAD_IDENTITY_TEST_MONGODB_URI;
const pdfText = (buffer) => {
  const source = buffer.toString('latin1');
  let output = '';
  for (const match of source.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let decoded;
    try { decoded = zlib.inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1'); } catch { continue; }
    for (const hex of decoded.matchAll(/<([0-9a-f]+)>/gi)) output += Buffer.from(hex[1], 'hex').toString('latin1');
  }
  return output;
};
test('Lead identity and related resource authorization use trusted ObjectIds', { skip: !uri, timeout: 90000 }, async (t) => {
  const parsed = new URL(uri);
  if (parsed.protocol !== 'mongodb:' || parsed.host !== '127.0.0.1:37197' || parsed.pathname !== '/codex-lead-identity-test' || parsed.searchParams.get('replicaSet') !== 'codexRbacValidation') throw Error('Refusing unsafe Lead test URI');
  // Do not let model initialization create collections or indexes before
  // the disposable process and data directory have been verified.
  await mongoose.connect(uri, { autoCreate: false, autoIndex: false });
  const admin = mongoose.connection.db.admin();
  const status = await admin.serverStatus();
  const opts = (await admin.command({ getCmdLineOpts: 1 })).parsed;
  if (status.pid !== Number(process.env.MAKER_CHECKER_EXPECTED_MONGOD_PID) || opts.replication?.replSet !== 'codexRbacValidation' || path.resolve(opts.storage?.dbPath || '').toLowerCase() !== path.resolve(__dirname, '../../.tmp-rbac-repl-37197').toLowerCase()) {
    await mongoose.disconnect(); throw Error('Disposable Lead test instance mismatch');
  }
  t.after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'isolated-lead-identity-test';
  t.after(() => { if (previousSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previousSecret; });
  const registry = buildRegistryFromWorkbook();
  await PermissionRegistry.create({ ...registry, active: true });
  await Role.create(registry.roles.map((role) => ({ ...role, active: true, registryVersion: registry.version, sourceChecksum: registry.source.checksum })));
  const specs = [
    ['Admin', 'admin', 'Admin'], ['Super Admin', 'super', 'Super'],
    ['Coordinator', 'coord-a', 'Shared Name'], ['Coordinator', 'coord-b', 'Shared Name'],
    ['Engineer', 'eng-a', 'Shared Engineer'], ['Engineer', 'eng-b', 'Shared Engineer'],
    ['Engineer', 'inactive', 'Inactive Engineer'], ['Engineer', 'deleted', 'Deleted Engineer'],
  ];
  const users = await User.create(specs.map(([role, key, name]) => ({ role, name, email: `${key}@example.test`, password: 'test-password', phoneNum: '1', isWork: key !== 'inactive', userDeleted: key === 'deleted' })));
  const [adminUser, superUser, coordA, coordB, engA, engB, inactive, deleted] = users;
  const values = (suffix, extra = {}) => ({ name: `Lead ${suffix}`, firstName: 'Test', lastName: suffix, company: 'Scope Company', email: `lead-${suffix}@example.test`, phone: '123', country: 'IN', state: 'X', city: 'Y', address: 'Z', createdBy: 'Shared Name', assignedTo: 'Shared Engineer', ...extra });
  const [own, other, historic, deletedOwn] = await Lead.create([
    values('own', { coordinator_id: coordA._id, engineer_id: engA._id }),
    values('other', { coordinator_id: coordB._id, engineer_id: engB._id }),
    values('historical'),
    values('deleted', { coordinator_id: coordA._id, engineer_id: engA._id, status: 'deleted' }),
  ]);
  const malformedId = new mongoose.Types.ObjectId();
  await Lead.collection.insertOne({ ...values('malformed'), _id: malformedId, coordinator_id: 'malformed-id', engineer_id: 'malformed-id', status: 'Work In Progress', createdAt: new Date(), updatedAt: new Date() });
  // No real email delivery: mock only the external provider boundary.
  const mailPath = require.resolve('../utils/sendEmail'); require(mailPath);
  const previousMail = require.cache[mailPath].exports; let sent = 0; const messages = [];
  require.cache[mailPath].exports = async (message) => { sent += 1; messages.push(message); };
  const app = express(); app.use(express.json());
  app.use('/api/leads', require('../routes/leads'));
  app.use('/api/logs', require('../routes/logs'));
  app.use('/api/reports', require('../routes/reports'));
  app.use('/api/remainders', require('../routes/reminder'));
  app.use('/api/users', require('../routes/users'));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); require.cache[mailPath].exports = previousMail; });
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (user, route, method = 'GET', body) => fetch(`${base}${route}`, { method, headers: { authorization: `Bearer ${issueSessionToken(user)}`, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });

  await t.test('lists, deleted lists and related filters ignore colliding names and invalid identities', async () => {
    for (const actor of [coordA, engA]) {
      const list = await (await request(actor, '/api/leads?coordinator_id=forged&engineer_id=forged')).json();
      assert.deepEqual(list.data.map((item) => String(item._id)), [String(own._id)]);
      const company = await (await request(actor, '/api/leads/company/Scope%20Company')).json();
      assert.deepEqual(company.data.map((item) => String(item._id)), [String(own._id)]);
      const trash = await (await request(actor, '/api/leads/deleted-leads')).json();
      assert.deepEqual(trash.data.map((item) => String(item._id)), [String(deletedOwn._id)]);
    }
    for (const actor of [adminUser, superUser]) {
      const list = await (await request(actor, '/api/leads')).json();
      assert.equal(list.data.length, 4);
    }
    const counts = await (await request(coordA, '/api/leads/engineers-with-task-count')).json();
    assert.equal(counts.data.find((user) => String(user._id) === String(engA._id)).taskCount, 1);
    assert.equal(counts.data.find((user) => String(user._id) === String(engB._id)).taskCount, 0);
    for (const actor of [coordA, engA]) {
      const directory = await (await request(actor, '/api/leads/engineers-with-task-count?role=Admin&userId=forged')).json();
      assert.ok(directory.data.length > 0);
      for (const engineer of directory.data) assert.deepEqual(Object.keys(engineer).sort(), ['_id', 'name', 'taskCount']);
      assert.ok(!directory.data.some((engineer) => [inactive, deleted].some((user) => String(user._id) === String(engineer._id))));
    }
    for (const actor of [adminUser, superUser]) {
      const directory = await (await request(actor, '/api/leads/engineers-with-task-count')).json();
      const engineer = directory.data.find((user) => String(user._id) === String(engA._id));
      assert.equal(engineer.email, engA.email); assert.equal(engineer.phoneNum, engA.phoneNum);
      assert.equal(engineer.active, engA.active);
    }
  });

  await t.test('object operations use the same role-specific scope and mask absent records', async () => {
    const engineerOnly = await Lead.create(values('engineer-only', { coordinator_id: coordB._id, engineer_id: engA._id }));
    const coordinatorOnly = await Lead.create(values('coordinator-only', { coordinator_id: coordA._id, engineer_id: engB._id }));
    const coordinatorList = await (await request(coordA, '/api/leads')).json();
    assert.equal(coordinatorList.data.some((lead) => String(lead._id) === String(engineerOnly._id)), false);
    assert.equal(coordinatorList.data.some((lead) => String(lead._id) === String(coordinatorOnly._id)), true);
    const engineerList = await (await request(engA, '/api/leads')).json();
    assert.equal(engineerList.data.some((lead) => String(lead._id) === String(engineerOnly._id)), true);
    assert.equal(engineerList.data.some((lead) => String(lead._id) === String(coordinatorOnly._id)), false);
    assert.equal((await request(coordA, `/api/leads/${engineerOnly._id}`, 'PUT', { description: 'forbidden' })).status, 404);
    assert.equal((await request(coordA, `/api/leads/${own._id}`, 'PUT', { description: 'allowed' })).status, 200);
    for (const id of [other._id, historic._id, malformedId, new mongoose.Types.ObjectId(), 'not-an-id']) {
      assert.equal((await request(coordA, `/api/leads/${id}`, 'PUT', { description: 'forbidden', assignedTo: 'Shared Engineer' })).status, 404);
      assert.equal((await request(coordA, `/api/leads/${id}/notes`, 'POST', { text: 'forbidden' })).status, 404);
      assert.equal((await request(coordA, `/api/leads/update-assigned-to/${id}`, 'PUT', { engineer_id: String(engA._id) })).status, 404);
      assert.equal((await request(coordA, `/api/leads/send-quotation/${id}`, 'POST', {})).status, 404);
    }
    assert.equal((await request(engA, `/api/leads/${other._id}`, 'PUT', { description: 'forbidden' })).status, 403, 'workbook action denied before scope');
    assert.equal((await request(adminUser, `/api/leads/${historic._id}`, 'PUT', { description: 'admin' })).status, 200);
    const deletable = await Lead.create(values('admin-delete', { coordinator_id: coordB._id }));
    assert.equal((await request(superUser, `/api/leads/${deletable._id}`, 'DELETE')).status, 200);
  });

  await t.test('creation and assignment trust server identity, validated targets and the assign grant', async () => {
    const baseBody = values('created', { coordinator_id: String(coordB._id), createdBy: 'forged', engineer_id: String(engA._id), assignedTo: 'forged' });
    const response = await request(coordA, '/api/leads', 'POST', baseBody);
    assert.equal(response.status, 201); const created = (await response.json()).data;
    assert.equal(String(created.coordinator_id), String(coordA._id)); assert.equal(created.createdBy, coordA.name);
    assert.equal(String(created.engineer_id), String(engA._id)); assert.equal(created.assignedTo, engA.name);
    assert.equal((await request(coordA, '/api/leads', 'POST', values('name-only', { assignedTo: engB.name }))).status, 400);
    assert.equal((await request(coordA, '/api/leads', 'POST', values('invalid-engineer', { engineer_id: String(coordB._id), assignedTo: coordB.name }))).status, 404);
    assert.equal((await request(coordA, `/api/leads/update-assigned-to/${own._id}`, 'PUT', { engineer_id: 'invalid' })).status, 400);
    assert.equal((await request(coordA, `/api/leads/update-assigned-to/${own._id}`, 'PUT', { engineer_id: String(coordB._id) })).status, 404);
    assert.equal((await request(coordA, `/api/leads/update-assigned-to/${own._id}`, 'PUT', { engineer_id: String(deleted._id) })).status, 404);
    assert.equal((await request(coordA, `/api/leads/update-assigned-to/${own._id}`, 'PUT', { engineer_id: String(inactive._id) })).status, 404, 'inactive engineer cannot receive a new assignment');
    const updated = await Lead.findById(own._id).lean(); assert.equal(String(updated.engineer_id), String(engA._id));
    assert.equal((await request(coordA, `/api/leads/${own._id}`, 'PUT', { assignedTo: engB.name, engineer_id: String(engB._id), coordinator_id: String(coordB._id), createdBy: 'forged' })).status, 200);
    const after = await Lead.findById(own._id).lean(); assert.equal(String(after.engineer_id), String(engA._id)); assert.equal(String(after.coordinator_id), String(coordA._id)); assert.equal(after.createdBy, 'Shared Name');
    assert.equal((await request(engA, `/api/leads/update-assigned-to/${own._id}`, 'PUT', { engineer_id: String(engB._id) })).status, 403);
  });

  await t.test('reports and exports use scoped ObjectIds, not matching names', async () => {
    const preview = await request(coordA, '/api/reports/preview', 'POST', { reportType: 'overall', selectedUser: String(coordB._id), searchTerm: 'Lead' });
    // Foreign directory selections are rejected before report generation.
    assert.equal(preview.status, 400);
    const excel = await request(coordA, '/api/reports/download/excel', 'POST', { reportType: 'overall', selectedUser: String(coordB._id) });
    assert.equal(excel.status, 400);
    const pdf = await request(coordA, '/api/reports/download/pdf', 'POST', { selectedUser: String(coordB._id) });
    assert.equal(pdf.status, 400);
    const ownPreview = await request(coordA, '/api/reports/preview', 'POST', { reportType: 'overall', selectedUser: String(coordA._id), searchTerm: 'lead-own@example.test' });
    assert.equal(ownPreview.status, 200); const data = (await ownPreview.json()).data;
    assert.equal(data.summary.totalLeads, 1); assert.equal(data.individualLeads[0].email, 'lead-own@example.test');
    const ownExcel = await request(coordA, '/api/reports/download/excel', 'POST', { reportType: 'overall', selectedUser: String(coordA._id), searchTerm: 'lead-own@example.test' });
    assert.equal(ownExcel.status, 200); const workbook = XLSX.read(Buffer.from(await ownExcel.arrayBuffer()));
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets.Leads); assert.equal(rows.length, 1); assert.equal(rows[0].Email, 'lead-own@example.test');
    const ownPdf = await request(coordA, '/api/reports/download/pdf', 'POST', { selectedUser: String(coordA._id), searchTerm: 'lead-own@example.test' });
    assert.equal(ownPdf.status, 200); const text = pdfText(Buffer.from(await ownPdf.arrayBuffer()));
    assert.match(text, /CRM Performance Report/); assert.match(text, /lead-own@example\.test/); assert.doesNotMatch(text, /lead-other@example\.test/);
    const adminPdf = await request(adminUser, '/api/reports/download/pdf', 'POST', { reportType: 'overall' });
    assert.equal(adminPdf.status, 200); assert.match(pdfText(Buffer.from(await adminPdf.arrayBuffer())), /lead-other@example\.test/);
  });

  await t.test('logs and reminders cannot reveal or reference another user’s Lead', async () => {
    await ActivityLog.create({ type: 'test', description: 'private other', userId: coordA._id, leadId: other._id });
    await ActivityLog.create({ type: 'test', description: 'visible own', userId: coordA._id, leadId: own._id });
    await ActivityLog.create({ type: 'test', description: 'mixed bulk', userId: coordA._id, leadIds: [own._id, other._id] });
    const logs = await (await request(coordA, '/api/logs')).json();
    assert.equal(logs.data.some((log) => log.description === 'private other'), false);
    assert.equal(logs.data.some((log) => log.description === 'mixed bulk'), false);
    assert.equal(logs.data.some((log) => log.description === 'visible own'), true);
    const reminder = { title: 'Test', date: new Date(Date.now() + 60000).toISOString(), leadId: String(other._id) };
    assert.equal((await request(coordA, '/api/remainders/addReminder', 'POST', reminder)).status, 404);
    assert.equal(sent, 0); assert.equal(await Reminder.countDocuments(), 0);
    await Reminder.create({ title: 'Historical private', date: new Date(), userId: coordA._id, leadId: other._id });
    const reminders = await (await request(coordA, '/api/remainders')).json();
    assert.equal(reminders.data.length, 0);
    assert.equal((await request(coordA, '/api/remainders/addReminder', 'POST', { ...reminder, leadId: String(own._id) })).status, 201);
    assert.equal(sent, 1);
    const ownReminders = await (await request(coordA, '/api/remainders')).json();
    assert.equal(ownReminders.data.length, 1);
  });

  await t.test('database-side reminder and bulk log filters enforce all related references', async () => {
    const dates = [1, 2, 3, 4].map((n) => new Date(Date.UTC(2026, 0, n)));
    await Reminder.create([
      { title: 'No link', date: dates[0], userId: coordA._id },
      { title: 'Deleted visible lead', date: dates[1], userId: coordA._id, leadId: deletedOwn._id },
      { title: 'Other owner', date: dates[2], userId: coordB._id, leadId: other._id },
      { title: 'Engineer own', date: dates[2], userId: engA._id, leadId: own._id },
      { title: 'Engineer inaccessible', date: dates[3], userId: engA._id, leadId: other._id },
    ]);
    await Reminder.collection.insertOne({ title: 'Malformed reference', date: dates[3], userId: coordA._id, leadId: 'malformed' });
    const result = await (await request(coordA, '/api/remainders')).json();
    assert.deepEqual(result.data.filter((r) => dates.some((d) => d.getTime() === new Date(r.date).getTime())).map((r) => r.title), ['No link', 'Deleted visible lead']);
    const engineerRows = (await (await request(engA, '/api/remainders')).json()).data;
    assert.ok(engineerRows.some((r) => r.title === 'Engineer own'));
    assert.ok(!engineerRows.some((r) => r.title === 'Engineer inaccessible'));
    for (const admin of [adminUser, superUser]) {
      const rows = (await (await request(admin, '/api/remainders')).json()).data;
      assert.ok(rows.some((r) => r.title === 'Other owner'));
      assert.ok(!rows.some((r) => r.title === 'Malformed reference'));
    }
    await ActivityLog.create([
      { type: 'test', description: 'own-unlinked', userId: coordA._id },
      { type: 'test', description: 'own-visible-bulk', userId: coordA._id, leadIds: [own._id, deletedOwn._id] },
      { type: 'test', description: 'own-missing-bulk', userId: coordA._id, leadIds: [own._id, new mongoose.Types.ObjectId()] },
      { type: 'test', description: 'others-unlinked', userId: coordB._id },
    ]);
    await ActivityLog.collection.insertMany([
      { type: 'test', description: 'malformed-single', userId: coordA._id, leadId: 'not-an-object-id', leadIds: [], createdAt: new Date() },
      { type: 'test', description: 'malformed-bulk', userId: coordA._id, leadIds: [own._id, 'not-an-object-id'], createdAt: new Date() },
    ]);
    const logs = (await (await request(coordA, '/api/logs')).json()).data;
    assert.ok(logs.some((v) => v.description === 'own-unlinked'));
    assert.ok(logs.some((v) => v.description === 'own-visible-bulk'));
    assert.ok(!logs.some((v) => v.description === 'own-missing-bulk'));
    assert.ok(!logs.some((v) => v.description === 'others-unlinked'));
    assert.ok(!logs.some((v) => v.description === 'malformed-single' || v.description === 'malformed-bulk'));
    // The workbook denies Coordinator audit_log:edit. Exercise resource scope
    // directly without pretending this controller call is a permitted route.
    assert.equal((await request(coordA, '/api/logs/mark-all-read', 'PUT', {})).status, 403);
    const res = { code: 200, status(n) { this.code = n; return this; }, json(body) { this.body = body; return this; } };
    await require('../controllers/logController').markAllLogsAsRead({ user: coordA }, res);
    assert.equal(res.code, 200);
    const marked = await ActivityLog.find({ description: { $in: ['own-unlinked', 'own-visible-bulk', 'own-missing-bulk', 'mixed bulk'] } }).lean();
    for (const log of marked) assert.equal(log.readBy.some((id) => String(id) === String(coordA._id)), ['own-unlinked', 'own-visible-bulk'].includes(log.description), log.description);
  });

  await t.test('new reminder internal recipients require explicit active non-deleted account flags', async () => {
    const missingWork = new mongoose.Types.ObjectId(); const missingDeleted = new mongoose.Types.ObjectId();
    const malformedWork = new mongoose.Types.ObjectId(); const arrayWork = new mongoose.Types.ObjectId();
    await User.collection.insertMany([
      { _id: missingWork, name: 'Missing work', email: 'missing-work@example.test', role: 'Engineer', userDeleted: false },
      { _id: missingDeleted, name: 'Missing deletion', email: 'missing-deleted@example.test', role: 'Engineer', isWork: true },
      { _id: malformedWork, name: 'Malformed work', email: 'malformed-work@example.test', role: 'Engineer', userDeleted: false, isWork: 'true' },
      { _id: arrayWork, name: 'Array work', email: 'array-work@example.test', role: 'Engineer', userDeleted: false, isWork: [true] },
    ]);
    const history = await Reminder.findOne({ title: 'Historical private' }).lean();
    const response = await request(coordA, '/api/remainders/addReminder', 'POST', {
      title: 'Recipient policy', date: new Date(Date.now() + 60000).toISOString(),
      engineerIds: [String(engA._id), String(engA._id).toUpperCase(), String(coordB._id), String(inactive._id), String(deleted._id), String(missingWork), String(missingDeleted), String(malformedWork), String(arrayWork), 'invalid', 123],
      customerEmails: ['external@example.test', 'external@example.test'], role: 'Admin', isWork: true, userDeleted: false,
    });
    assert.equal(response.status, 201);
    const body = await response.json(); assert.equal(body.reminder.email, undefined);
    assert.deepEqual(new Set(messages.at(-1).to.split(',')), new Set([engA.email, coordB.email, 'external@example.test']));
    assert.equal(messages.at(-1).to.split(',').length, 3);
    assert.deepEqual(await Reminder.findById(history._id).lean(), history);
    const directory = (await (await request(coordA, '/api/leads/engineers-with-task-count')).json()).data;
    for (const invalid of [missingWork, missingDeleted, malformedWork, arrayWork]) assert.ok(!directory.some((user) => String(user._id) === String(invalid)));
  });

  await t.test('assignment transactions roll back Lead and Engineer guard writes on audit failure', async () => {
    const original = ActivityLog.create;
    const beforeGuard = (await User.findById(engA._id).select('+assignmentGuardVersion')).assignmentGuardVersion;
    const beforeLead = await Lead.findById(own._id).lean();
    ActivityLog.create = async () => { throw new Error('simulated audit failure'); };
    try {
      const created = await request(coordA, '/api/leads', 'POST', values('rollback-create', { engineer_id: String(engA._id) }));
      assert.equal(created.status, 400);
      assert.equal(await Lead.countDocuments({ email: 'lead-rollback-create@example.test' }), 0);
      const updated = await request(coordA, `/api/leads/update-assigned-to/${own._id}`, 'PUT', { engineer_id: String(engA._id) });
      assert.equal(updated.status, 500);
      assert.equal(String((await Lead.findById(own._id)).engineer_id), String(beforeLead.engineer_id));
      assert.equal((await User.findById(engA._id).select('+assignmentGuardVersion')).assignmentGuardVersion, beforeGuard);
    } finally { ActivityLog.create = original; }
  });

  await t.test('mark-read rechecks Lead ownership when a concurrent ownership change commits first', async () => {
    const lead = await Lead.create(values('log-race', { coordinator_id: coordA._id }));
    const log = await ActivityLog.create({ type: 'test', description: 'concurrent-ownership-change', userId: coordA._id, leadId: lead._id });
    const session = await mongoose.startSession();
    session.startTransaction();
    try {
      await Lead.updateOne({ _id: lead._id }, { $set: { coordinator_id: coordB._id } }, { session });
      const res = { code: 200, status(n) { this.code = n; return this; }, json(body) { this.body = body; return this; } };
      const marking = require('../controllers/logController').markAllLogsAsRead({ user: coordA }, res);
      await new Promise((resolve) => setTimeout(resolve, 150));
      await session.commitTransaction();
      await marking;
      assert.equal(res.code, 200);
      const after = await ActivityLog.findById(log._id).lean();
      assert.equal(after.readBy.some((id) => String(id) === String(coordA._id)), false);
    } finally { if (session.inTransaction()) await session.abortTransaction(); await session.endSession(); }
  });

  await t.test('concurrent assignment and deactivation serialize on the Engineer User', async () => {
    const target = await User.create({ role: 'Engineer', name: 'Concurrent Engineer', email: 'concurrent@example.test', password: 'test-password', phoneNum: '1', isWork: true, userDeleted: false });
    const original = User.findOneAndUpdate;
    let reached, release;
    const locked = new Promise((resolve) => { reached = resolve; });
    const gate = new Promise((resolve) => { release = resolve; });
    let held = false;
    User.findOneAndUpdate = async function (filter, update, options) {
      const result = await original.call(this, filter, update, options);
      if (!held && String(filter._id) === String(target._id)) { held = true; reached(); await gate; }
      return result;
    };
    try {
      const assign = request(coordA, `/api/leads/update-assigned-to/${own._id}`, 'PUT', { engineer_id: String(target._id) });
      await locked;
      const deactivate = request(adminUser, `/api/users/${target._id}`, 'PUT', { isWork: false });
      await new Promise((resolve) => setTimeout(resolve, 150));
      release();
      assert.equal((await assign).status, 200);
      assert.equal((await deactivate).status, 200);
      assert.equal((await User.findById(target._id)).isWork, false);
      assert.equal(String((await Lead.findById(own._id)).engineer_id), String(target._id), 'historical assignment retained');
      assert.equal((await request(coordA, `/api/leads/update-assigned-to/${own._id}`, 'PUT', { engineer_id: String(target._id) })).status, 404);
    } finally { release(); User.findOneAndUpdate = original; }
  });

  await t.test('concurrent Lead assignments commit coherent identity and display fields', async () => {
    const versions = await Promise.all([engA, engB].map(async (u) => (await User.findById(u._id)).sessionVersion));
    const results = await Promise.all([engA, engB].map((engineer) => request(coordA, `/api/leads/update-assigned-to/${own._id}`, 'PUT', { engineer_id: String(engineer._id) })));
    assert.deepEqual(results.map((r) => r.status), [200, 200]);
    const lead = await Lead.findById(own._id).lean();
    const selected = [engA, engB].find((u) => String(u._id) === String(lead.engineer_id));
    assert.ok(selected); assert.equal(lead.assignedTo, selected.name);
    assert.deepEqual(await Promise.all([engA, engB].map(async (u) => (await User.findById(u._id)).sessionVersion)), versions, 'assignment does not invalidate Engineer sessions');
  });

  await t.test('deactivation committing first prevents concurrent assigned Lead creation', async () => {
    const target = await User.create({ role: 'Engineer', name: 'First Deactivation', email: 'deactivate-first@example.test', password: 'test-password', phoneNum: '1', isWork: true, userDeleted: false });
    const original = User.prototype.save;
    let reached, release, held = false;
    const locked = new Promise((resolve) => { reached = resolve; });
    const gate = new Promise((resolve) => { release = resolve; });
    User.prototype.save = async function (...args) {
      const result = await original.apply(this, args);
      if (!held && String(this._id) === String(target._id) && this.isWork === false) { held = true; reached(); await gate; }
      return result;
    };
    try {
      const deactivate = request(adminUser, `/api/users/${target._id}`, 'PUT', { isWork: false });
      await locked;
      const create = request(coordA, '/api/leads', 'POST', values('deactivation-first', { engineer_id: String(target._id) }));
      await new Promise((resolve) => setTimeout(resolve, 150));
      release();
      assert.equal((await deactivate).status, 200);
      assert.equal((await create).status, 404);
      assert.equal(await Lead.countDocuments({ email: 'lead-deactivation-first@example.test' }), 0);
    } finally { release(); User.prototype.save = original; }
  });

  await t.test('inconsistent or unavailable registry denies related-resource access', async () => {
    const original = await PermissionRegistry.findOne({ version: registry.version }).lean();
    try {
      await PermissionRegistry.collection.updateOne({ _id: original._id }, { $set: { active: false } });
      assert.equal((await request(coordA, '/api/remainders')).status, 503);
      assert.equal((await request(coordA, '/api/logs')).status, 503);
      await PermissionRegistry.collection.deleteOne({ _id: original._id });
      assert.equal((await request(coordA, '/api/remainders')).status, 503);
      assert.equal((await request(coordA, '/api/logs')).status, 503);
    } finally { await PermissionRegistry.collection.replaceOne({ _id: original._id }, original, { upsert: true }); }
  });
});
