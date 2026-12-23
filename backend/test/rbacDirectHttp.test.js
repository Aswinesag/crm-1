const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Role = require('../models/Role');
const PermissionRegistry = require('../models/PermissionRegistry');
const Invoice = require('../models/Invoice');
const { buildRegistryFromWorkbook } = require('../services/rbacRegistryService');
const invoiceRoutes = require('../routes/invoiceRoutes');

test('actual invoice router rejects invalid sessions, forged claims and unavailable registry before mutation', async () => {
  const priorSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'rbac-direct-http-isolated-test';
  const original = { user: User.findById, role: Role.findOne, registry: PermissionRegistry.findOne, create: Invoice.create };
  const registry = { ...buildRegistryFromWorkbook(), active: true };
  let actor = { _id: '507f1f77bcf86cd799439011', role: 'Engineer', isWork: true, userDeleted: false, sessionVersion: 1 };
  let registryMode = 'valid'; let writes = 0;
  User.findById = () => ({ select: async () => actor });
  PermissionRegistry.findOne = async () => {
    if (registryMode === 'error') throw new Error('private infrastructure detail');
    return registryMode === 'missing' ? null : registry;
  };
  Role.findOne = async ({ key }) => ({ ...registry.roles.find((r) => r.key === key), active: true, registryVersion: registry.version, sourceChecksum: registry.source.checksum });
  Invoice.create = async () => { writes += 1; throw new Error('Unexpected invoice write'); };
  const app = express(); app.use(express.json()); app.use('/api/invoices', invoiceRoutes);
  const server = await new Promise((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  const token = (claims = {}, options = {}) => jwt.sign({ id: actor?._id || '507f1f77bcf86cd799439011', sv: 1, ...claims }, process.env.JWT_SECRET, { expiresIn: '1h', ...options });
  const request = async (bearer) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/invoices`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
      body: JSON.stringify({ role: 'Super Admin', userId: 'forged', permissions: ['invoices:create'], status: 'Paid' }),
    });
    return { status: res.status, text: await res.text() };
  };
  try {
    const valid = token({ role: 'Super Admin', permissions: ['invoices:create'] });
    for (const credential of [null, 'invalid', token({}, { expiresIn: -1 })]) assert.equal((await request(credential)).status, 401);
    for (const invalid of [null, { ...actor, userDeleted: true }, { ...actor, isWork: false }, { ...actor, sessionVersion: 2 }]) {
      const saved = actor; actor = invalid;
      assert.equal((await request(valid)).status, 401); actor = saved;
    }
    assert.equal((await request(valid)).status, 403);
    actor = { ...actor, role: 'Super Admin forged' };
    assert.equal((await request(valid)).status, 403);
    actor = { ...actor, role: 'Admin' };
    for (const mode of ['missing', 'error']) {
      registryMode = mode; const result = await request(valid);
      assert.equal(result.status, 503); assert.doesNotMatch(result.text, /private infrastructure|stack|secret/i);
    }
    assert.equal(writes, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    User.findById = original.user; Role.findOne = original.role; PermissionRegistry.findOne = original.registry; Invoice.create = original.create;
    if (priorSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = priorSecret;
  }
});
require('./helpers/mockEmptyPermissionConfiguration');
