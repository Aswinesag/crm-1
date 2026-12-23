const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const User = require('../models/User');
const Role = require('../models/Role');
const PermissionRegistry = require('../models/PermissionRegistry');
const { buildRegistryFromWorkbook, getPermissionDecision } = require('../services/rbacRegistryService');
const { issueSessionToken } = require('../utils/authSession');
const jwt = require('jsonwebtoken');
const { createAuthorizeMiddleware } = require('../middleware/authorize');
const { protect } = require('../middleware/auth');
const http = require('node:http');

test('read-only permission endpoints derive the role from the session and fail closed', async () => {
  const secret = process.env.JWT_SECRET; process.env.JWT_SECRET = 'permissions-endpoint-test';
  const originals = { user: User.findById, role: Role.findOne, registry: PermissionRegistry.findOne };
  const registry = { ...buildRegistryFromWorkbook(), active: true };
  let actor = { _id: '507f1f77bcf86cd799439011', role: 'Engineer', isWork: true, userDeleted: false, sessionVersion: 0 };
  let registryAvailable = true;
  let registryOverride;
  let roleOverride;
  let registryThrows = false;
  let roleThrows = false;
  let inactiveTarget;
  User.findById = () => ({ select: async () => actor });
  PermissionRegistry.findOne = async () => { if (registryThrows) throw new Error('registry unavailable'); return registryOverride !== undefined ? registryOverride : registryAvailable ? registry : null; };
  Role.findOne = async ({ key }) => { if (roleThrows) throw new Error('role unavailable'); return roleOverride !== undefined ? roleOverride : ({ ...registry.roles.find((item) => item.key === key), active: key !== inactiveTarget, registryVersion: registry.version, sourceChecksum: registry.source.checksum }); };
  const app = express(); app.use(express.json()); app.use('/api/auth', require('../routes/auth'));
  // Current approved workbook grants matrix view to every supported role. An
  // injected denied decision tests the guard without altering the workbook.
  app.get('/test-denied-matrix', protect, createAuthorizeMiddleware(async () => ({ allowed: false, status: 403 }))('role_permission_settings', 'view'), (_req, res) => res.json({ success: true }));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const url = `http://127.0.0.1:${server.address().port}/api/auth/permissions`;
  const request = (suffix = '', token) => fetch(`${url}${suffix}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  try {
    assert.equal((await request()).status, 401);
    assert.equal((await request('/matrix')).status, 401);
    for (const bad of ['not-a-token', jwt.sign({ id: actor._id, sv: 0 }, 'wrong-secret', { expiresIn: '1h' }), jwt.sign({ id: actor._id, sv: 0, exp: Math.floor(Date.now() / 1000) - 1 }, process.env.JWT_SECRET)]) {
      assert.equal((await request('', bad)).status, 401);
      assert.equal((await request('/matrix', bad)).status, 401);
    }
    const token = issueSessionToken(actor);
    const forgedClaimsToken = jwt.sign({ id: actor._id, sv: 0, role: 'Super Admin', permissions: ['role_permission_settings:assign'], isAdmin: true }, process.env.JWT_SECRET, { expiresIn: '1h' });
    assert.equal((await (await request('', forgedClaimsToken)).json()).data.role.key, 'engineer');
    const result = await request('?role=Super%20Admin&userId=forged', token); assert.equal(result.status, 200);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    const snapshot = (await result.json()).data;
    assert.equal(snapshot.role.key, 'engineer'); assert.equal(snapshot.permissions.length, 30); assert.equal(snapshot.inventoryScope, 'unavailable');
    assert.deepEqual(snapshot.assignableRoles, []);
    for (const item of snapshot.permissions) for (const action of snapshot.actions) assert.equal(item.decisions[action.key], getPermissionDecision(registry, 'engineer', item.moduleKey, action.key));
    assert.equal((await request('/matrix', token)).status, 403);
    actor = { ...actor, role: 'Admin' };
    const matrixResponse = await request('/matrix', issueSessionToken(actor)); assert.equal(matrixResponse.status, 200);
    const matrix = (await matrixResponse.json()).data;
    assert.equal(matrix.roles.length, 14); assert.equal(matrix.modules.length, 30); assert.equal(matrix.actions.length, 8); assert.equal(matrix.permissions.length * matrix.actions.length, 3360);
    for (const row of matrix.permissions) for (const action of matrix.actions) assert.equal(row.decisions[action.key], getPermissionDecision(registry, row.roleKey, row.moduleKey, action.key));
    const pairs = new Map(matrix.permissions.map((row) => [`${row.roleKey}:${row.moduleKey}`, row]));
    assert.equal(pairs.size, 420);
    assert.equal(new Set(matrix.roles.map((role) => role.key)).size, 14);
    assert.equal(new Set(matrix.modules.map((module) => module.key)).size, 30);
    assert.equal(new Set(matrix.actions.map((action) => action.key)).size, 8);
    for (const role of registry.roles) for (const module of registry.modules) for (const action of registry.actions) {
      assert.equal(pairs.get(`${role.key}:${module.key}`)?.decisions[action.key], getPermissionDecision(registry, role.key, module.key, action.key));
    }
    actor = { ...actor, role: 'Engineer' };
    const forged = await new Promise((resolve, reject) => {
      const body = JSON.stringify({ role: 'Super Admin', userId: 'forged', permissions: { admin: true } });
      const req = http.request(`${url}?role=Super%20Admin&userId=forged`, { method: 'GET', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'x-user-id': 'forged', 'x-role': 'Super Admin' } }, (res) => {
        let raw = ''; res.on('data', (chunk) => { raw += chunk; }); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(raw) }));
      });
      req.on('error', reject); req.end(body);
    });
    assert.equal(forged.status, 200); assert.equal(forged.body.data.role.key, 'engineer'); assert.equal(forged.body.data.inventoryScope, 'unavailable');
    assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/test-denied-matrix`, { headers: { authorization: `Bearer ${token}` } })).status, 403);
    actor = { ...actor, role: 'Admin', sessionVersion: 1 };
    assert.equal((await request('', token)).status, 401);
    const adminToken = issueSessionToken(actor);
    const adminSnapshot = (await (await request('', adminToken)).json()).data;
    assert.equal(adminSnapshot.role.key, 'admin');
    assert.equal(adminSnapshot.inventoryScope, 'company_wide');
    assert.deepEqual(adminSnapshot.assignableRoles, require('../services/roleAvailabilityService').ASSIGNABLE_ROLES);
    inactiveTarget = 'engineer';
    const filteredSnapshot = (await (await request('', adminToken)).json()).data;
    assert.equal(filteredSnapshot.assignableRoles.includes('engineer'), false);
    assert.equal(filteredSnapshot.assignableRoles.length, 13);
    inactiveTarget = undefined;
    actor = { ...actor, role: 'admin' };
    assert.equal((await (await request('', adminToken)).json()).data.role.key, 'admin');
    actor = { ...actor, role: 'manager' };
    assert.equal((await (await request('', issueSessionToken(actor))).json()).data.inventoryScope, 'warehouse_membership');
    actor = { ...actor, role: 'Engineer', sessionVersion: 0 };
    registryAvailable = false; assert.equal((await request('', token)).status, 503); assert.equal((await request('/matrix', token)).status, 503);
    registryAvailable = true; actor = { ...actor, role: 'unknown' }; assert.equal((await request('', token)).status, 403); assert.equal((await request('/matrix', token)).status, 403);
    actor = { ...actor, role: 'Engineer', sessionVersion: 1 }; assert.equal((await request('', token)).status, 401);
    actor = { ...actor, sessionVersion: 0 };
    const tampered = structuredClone(registry);
    tampered.permissions[0].decisions.view = !tampered.permissions[0].decisions.view;
    for (const fixture of [null, { ...registry, active: false }, { ...registry, version: 'wrong' }, { ...registry, source: { ...registry.source, checksum: 'bad' } }, { ...registry, permissions: registry.permissions.slice(1) }, tampered]) {
      registryOverride = fixture;
      assert.equal((await request('', token)).status, 503); assert.equal((await request('/matrix', token)).status, 503);
    }
    registryOverride = undefined; registryThrows = true;
    assert.equal((await request('', token)).status, 503); assert.equal((await request('/matrix', token)).status, 503); registryThrows = false;
    for (const fixture of [null, { ...registry.roles.find((r) => r.key === 'engineer'), active: true, registryVersion: 'wrong', sourceChecksum: registry.source.checksum }]) {
      roleOverride = fixture;
      assert.equal((await request('', token)).status, 503); assert.equal((await request('/matrix', token)).status, 503);
    }
    roleOverride = { ...registry.roles.find((r) => r.key === 'engineer'), active: false, registryVersion: registry.version, sourceChecksum: registry.source.checksum };
    assert.equal((await request('', token)).status, 403); assert.equal((await request('/matrix', token)).status, 403);
    roleOverride = undefined; roleThrows = true;
    assert.equal((await request('', token)).status, 503); assert.equal((await request('/matrix', token)).status, 503);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    User.findById = originals.user; Role.findOne = originals.role; PermissionRegistry.findOne = originals.registry;
    if (secret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = secret;
  }
});
require('./helpers/mockEmptyPermissionConfiguration');
