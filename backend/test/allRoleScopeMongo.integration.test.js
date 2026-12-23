// Destructive synthetic test. Never reads .env or falls back to app config.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const mongoose = require('mongoose');
const { ROLES } = require('../services/rbacRegistryService');
const { scopeForResource, scopedIdQuery } = require('../services/resourceScopeService');

const EXPECTED_URI = 'mongodb://127.0.0.1:39283/codex-rbac14-scope-test?replicaSet=codexRbac14Test';
const EXPECTED_DIR = path.resolve(__dirname, '../../.tmp-rbac14-scope-39283').toLowerCase();
const validateTarget = (uri, pid) => {
  if (uri !== EXPECTED_URI || !Number.isSafeInteger(pid) || pid <= 0) throw new Error('Refusing non-disposable target');
  const parsed = new URL(uri);
  if (parsed.host !== '127.0.0.1:39283' || parsed.pathname !== '/codex-rbac14-scope-test' || parsed.searchParams.get('replicaSet') !== 'codexRbac14Test') throw new Error('Refusing non-disposable URI');
};

test('target guard rejects alternative hosts, databases, parameters and missing PID', () => {
  for (const uri of [undefined, '', 'mongodb://localhost:39283/codex-rbac14-scope-test?replicaSet=codexRbac14Test', 'mongodb://127.0.0.1:39283/development?replicaSet=codexRbac14Test', `${EXPECTED_URI}&x=1`]) assert.throws(() => validateTarget(uri, 1), /Refusing/);
  assert.throws(() => validateTarget(EXPECTED_URI, 0), /Refusing/);
});

test('real MongoDB enforces all canonical roles personal-scope BSON predicates', async (t) => {
  const uri = process.env.RBAC14_TEST_URI; const pid = Number(process.env.RBAC14_TEST_MONGOD_PID); validateTarget(uri, pid);
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 8000 });
  let verified = false;
  t.after(async () => { try { if (verified && mongoose.connection.name === 'codex-rbac14-scope-test') await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); } });
  const admin = mongoose.connection.db.admin(); const status = await admin.serverStatus(); const options = (await admin.command({ getCmdLineOpts: 1 })).parsed; const hello = await admin.command({ hello: 1 });
  if (status.pid !== pid || options.net?.port !== 39283 || options.replication?.replSet !== 'codexRbac14Test' || path.resolve(options.storage?.dbPath || '').toLowerCase() !== EXPECTED_DIR || hello.setName !== 'codexRbac14Test' || !hello.isWritablePrimary || mongoose.connection.name !== 'codex-rbac14-scope-test') throw new Error('Refusing: process identity mismatch');
  assert.equal((await mongoose.connection.db.listCollections({}, { nameOnly: true }).toArray()).length, 0); verified = true;
  const first = new mongoose.Types.ObjectId(), second = new mongoose.Types.ObjectId();
  const ids = Array.from({ length: 5 }, () => new mongoose.Types.ObjectId());
  const leads = mongoose.connection.db.collection('synthetic_leads');
  await leads.insertMany([
    { _id: ids[0], coordinator_id: first, engineer_id: second, status: 'Open' },
    { _id: ids[1], coordinator_id: second, engineer_id: first, status: 'Open' },
    { _id: ids[2], coordinator_id: second, engineer_id: second, status: 'Open' },
    { _id: ids[3], coordinator_id: [first], engineer_id: String(first), status: 'Open' },
    { _id: ids[4], coordinator_id: first, status: 'deleted' },
  ]);
  const ticketIds = Array.from({ length: 3 }, () => new mongoose.Types.ObjectId());
  const tickets = mongoose.connection.db.collection('synthetic_tickets');
  await tickets.insertMany([{ _id: ticketIds[0], user: first, status: 'active' }, { _id: ticketIds[1], user: second, status: 'active' }, { _id: ticketIds[2], user: [first], status: 'active' }]);
  const directory = mongoose.connection.db.collection('synthetic_directory'); await directory.insertMany([{ _id: first }, { _id: second }]);
  const listed = async (collection, filter) => (await collection.find(filter).project({ _id: 1 }).toArray()).map((item) => String(item._id)).sort();
  for (const role of ROLES) {
    const user = { _id: first, role: role.key, isWork: true, userDeleted: false };
    const broad = ['admin', 'super_admin'].includes(role.key);
    const expectedLeads = broad || role.key === 'manager' ? ids.slice(0, 4) : role.key === 'coordinator' ? [ids[0]] : role.key === 'engineer' ? [ids[1]] : ids.slice(0, 2);
    assert.deepEqual(await listed(leads, scopeForResource(user, 'lead')), expectedLeads.map(String).sort(), `${role.key} lead scope`);
    assert.deepEqual(await listed(tickets, scopeForResource(user, 'ticket')), (broad ? ticketIds : [ticketIds[0]]).map(String).sort(), `${role.key} ticket scope`);
    assert.deepEqual(await listed(directory, scopeForResource(user, 'user_directory')), (broad ? [first, second] : [first]).map(String).sort(), `${role.key} directory scope`);
    if (!broad) {
      const result = await tickets.updateOne(scopedIdQuery(user, 'ticket', ticketIds[1]), { $set: { status: 'closed' } });
      assert.equal(result.matchedCount, 0, `${role.key} cannot update another user's ticket`);
      const malformed = await tickets.updateOne(scopedIdQuery(user, 'ticket', ticketIds[2]), { $set: { status: 'closed' } });
      assert.equal(malformed.matchedCount, 0, `${role.key} cannot update array-owned ticket`);
    }
  }
  assert.equal((await tickets.findOne({ _id: ticketIds[1] })).status, 'active');
  assert.equal((await tickets.findOne({ _id: ticketIds[2] })).status, 'active');
});
