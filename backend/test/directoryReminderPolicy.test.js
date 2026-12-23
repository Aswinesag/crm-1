// All persistence and email operations in this file are explicitly mocked.
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const User = require('../models/User');
const Lead = require('../models/Lead');
const Reminder = require('../models/Reminder');
const mailPath = require.resolve('../utils/sendEmail');
require(mailPath);
const originalMail = require.cache[mailPath].exports;
const sent = [];
require.cache[mailPath].exports = async (message) => { sent.push(message); };
const leads = require('../controllers/leadController');
const reminders = require('../controllers/reminderController');
require.cache[mailPath].exports = originalMail;

const id = '65a000000000000000000001';
const engineerId = '65a000000000000000000002';
const response = () => ({ code: 200, status(n) { this.code = n; return this; }, json(value) { this.body = value; return this; } });
const actor = (role) => ({ _id: new mongoose.Types.ObjectId(id), role, isWork: true, userDeleted: false, name: 'Actor' });

test('directory exposes approved role-specific fields and keeps Lead count scope', async (t) => {
  let projection; let filter; let pipeline;
  const engineer = { _id: new mongoose.Types.ObjectId(engineerId), name: 'Engineer', email: 'private@example.test', phoneNum: '123', active: 'Online', extra: 'private' };
  engineer.toObject = () => ({ _id: engineer._id, name: engineer.name, email: engineer.email, phoneNum: engineer.phoneNum, active: engineer.active });
  t.mock.method(User, 'find', (q) => { filter = q; return { select: async (value) => { projection = value; return [engineer]; } }; });
  t.mock.method(Lead, 'aggregate', async (value) => { pipeline = value; return [{ _id: engineer._id, count: 2 }]; });
  for (const role of ['Coordinator', 'Engineer', 'Admin', 'Super Admin']) {
    const res = response();
    await leads.getEngineersWithTaskCount({ user: actor(role), query: { role: 'Super Admin', userId: engineerId }, body: { role: 'Super Admin' } }, res);
    assert.equal(res.code, 200);
    assert.deepEqual(filter.role.$in, ['Engineer', 'engineer']); assert.equal(filter.isWork, true); assert.equal(filter.userDeleted, false);
    assert.ok(filter.$expr.$and.some((entry) => entry.$eq[0].$type === '$role' && entry.$eq[1] === 'string'));
    assert.equal(res.body.data[0].taskCount, 2);
    if (['Coordinator', 'Engineer'].includes(role)) {
      assert.equal(projection, 'name');
      assert.deepEqual(Object.keys(res.body.data[0]).sort(), ['_id', 'name', 'taskCount']);
      const field = role === 'Coordinator' ? 'coordinator_id' : 'engineer_id';
      assert.equal(String(pipeline[0].$match[field]), id);
    } else {
      assert.equal(projection, 'name email phoneNum active');
      assert.equal(res.body.data[0].email, engineer.email);
      assert.equal(res.body.data[0].phoneNum, engineer.phoneNum);
      assert.equal(res.body.data[0].active, engineer.active);
      assert.deepEqual(pipeline[0].$match, {});
    }
  }
});

test('directory fails closed for unknown, unsupported, inactive and malformed actors', async (t) => {
  let reads = 0;
  t.mock.method(User, 'find', () => { reads++; throw new Error('unexpected directory read'); });
  for (const user of [null, actor('manager'), actor('sales_manager'), { ...actor('Admin'), _id: 'invalid' }, { ...actor('Admin'), isWork: false }, { ...actor('Admin'), userDeleted: true }]) {
    const res = response(); await leads.getEngineersWithTaskCount({ user, body: { role: 'Admin' } }, res);
    assert.equal(res.code, 403);
  }
  assert.equal(reads, 0);
});

test('reminder deduplicates valid IDs and selects only explicit boolean-eligible users', async (t) => {
  sent.length = 0; let query; let creates = 0;
  const records = [
    { _id: engineerId, role: 'Engineer', userDeleted: false, isWork: true, email: 'engineer@example.test' },
    { _id: '65a000000000000000000003', role: 'Coordinator', userDeleted: false, isWork: true, email: 'coordinator@example.test' },
    { _id: '65a000000000000000000004', userDeleted: false, isWork: false, email: 'inactive@example.test' },
    { _id: '65a000000000000000000005', userDeleted: true, isWork: true, email: 'deleted@example.test' },
    { _id: '65a000000000000000000006', userDeleted: false, email: 'unknown@example.test' },
    { _id: '65a000000000000000000007', userDeleted: false, isWork: [true], email: 'malformed@example.test' },
  ];
  t.mock.method(Reminder, 'create', async (doc) => { creates++; return doc; });
  t.mock.method(User, 'find', (q) => { query = q; return { select: async () => records.filter((u) => q._id.$in.includes(u._id) && u.userDeleted === false && u.isWork === true) }; });
  const res = response();
  await reminders.addReminder({ user: actor('Coordinator'), body: {
    title: 'Test', date: '2027-01-01', engineerIds: [...records.map((u) => u._id), engineerId.toUpperCase(), 'invalid', 123],
    customerEmails: ['external@example.test', 'external@example.test'], userDeleted: false, isWork: true,
  } }, res);
  assert.equal(res.code, 201); assert.equal(creates, 1);
  assert.equal(query.isWork, true); assert.equal(query.userDeleted, false);
  assert.equal(query._id.$in.length, records.length);
  assert.deepEqual(query.$expr.$and.map((entry) => entry.$eq[1]), ['bool', 'bool']);
  assert.deepEqual(new Set(sent[0].to.split(',')), new Set(['engineer@example.test', 'coordinator@example.test', 'external@example.test']));
  assert.equal(sent[0].to.split(',').length, 3);
  assert.equal(res.body.reminder.engineerIds, undefined);
});
