const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { buildRegistryFromWorkbook, getPermissionDecision, MODULES, ACTIONS, REGISTRY_VERSION, DEFAULT_WORKBOOK_PATH } = require('../services/rbacRegistryService');
const { resolvePermission } = require('../services/authorizationService');
const { createAuthorizeMiddleware } = require('../middleware/authorize');

const registryTemplate = buildRegistryFromWorkbook();
const clone = (value) => JSON.parse(JSON.stringify(value));
const activeRegistry = () => ({ ...clone(registryTemplate), active: true });

const user = (role = 'Admin', overrides = {}) => ({
  _id: '507f1f77bcf86cd799439011',
  role,
  userDeleted: false,
  isWork: true,
  ...overrides,
});

const canonicalRole = (registry, key, overrides = {}) => {
  const role = registry.roles.find((entry) => entry.key === key);
  return {
    ...role,
    active: true,
    registryVersion: registry.version,
    sourceChecksum: registry.source.checksum,
    ...overrides,
  };
};

const modelsFor = (registry = activeRegistry(), roleOverrides = {}) => ({
  PermissionRegistry: { findOne: async () => registry },
  Role: {
    findOne: async ({ key }) => canonicalRole(registry, key, roleOverrides[key]),
  },
});

test('resolves an exact allowed permission from the active canonical registry', async () => {
  const registry = activeRegistry();
  const result = await resolvePermission({ user: user(), moduleKey: 'customer_payments', actionKey: 'approve', models: modelsFor(registry) });
  assert.equal(result.allowed, true);
  assert.equal(result.roleKey, 'admin');
  assert.equal(result.registryVersion, REGISTRY_VERSION);
});

test('denies exact denied, unknown-role, unknown-module, unknown-action and missing-user requests', async () => {
  const registry = activeRegistry();
  const models = modelsFor(registry);
  assert.equal((await resolvePermission({ user: user('Engineer'), moduleKey: 'products', actionKey: 'create', models })).status, 403);
  assert.equal((await resolvePermission({ user: user('Unknown Role'), moduleKey: 'products', actionKey: 'view', models })).status, 403);
  assert.equal((await resolvePermission({ user: user(), moduleKey: 'unknown_module', actionKey: 'view', models })).status, 403);
  assert.equal((await resolvePermission({ user: user(), moduleKey: 'products', actionKey: 'unknown_action', models })).status, 403);
  assert.equal((await resolvePermission({ user: null, moduleKey: 'products', actionKey: 'view', models })).status, 401);
});

test('fails closed when the registry is missing, wrong-version, inactive, invalid or unreadable', async () => {
  const valid = activeRegistry();
  const unavailableCases = [
    { registry: null },
    { registry: { ...valid, version: 'other-version' } },
    { registry: { ...valid, active: false } },
    { registry: { ...valid, permissions: [] } },
    { error: new Error('database unavailable') },
  ];
  for (const scenario of unavailableCases) {
    const models = scenario.error
      ? { PermissionRegistry: { findOne: async () => { throw scenario.error; } }, Role: { findOne: async () => null } }
      : modelsFor(scenario.registry);
    const result = await resolvePermission({ user: user(), moduleKey: 'products', actionKey: 'view', models });
    assert.deepEqual({ allowed: result.allowed, status: result.status }, { allowed: false, status: 503 });
  }
});

test('fails closed when a persisted decision or workbook checksum is altered', async () => {
  const tampered = activeRegistry();
  const decision = tampered.permissions.find((entry) => entry.roleKey === 'engineer' && entry.moduleKey === 'products');
  assert.equal(decision.decisions.create, false);
  decision.decisions.create = true;
  assert.equal((await resolvePermission({ user: user('Engineer'), moduleKey: 'products', actionKey: 'create', models: modelsFor(tampered) })).status, 503);
  const invalidChecksum = activeRegistry();
  invalidChecksum.source.checksum = 'f'.repeat(64);
  assert.equal((await resolvePermission({ user: user(), moduleKey: 'products', actionKey: 'view', models: modelsFor(invalidChecksum) })).status, 503);
  const extraAction = activeRegistry();
  extraAction.permissions[0].decisions.unapproved = true;
  assert.equal((await resolvePermission({ user: user(), moduleKey: 'products', actionKey: 'view', models: modelsFor(extraAction) })).status, 503);
});

test('fails closed when the authoritative workbook is unavailable', async () => {
  const original = fs.readFileSync;
  fs.readFileSync = function (filename, ...args) {
    if (filename === DEFAULT_WORKBOOK_PATH) throw new Error('private filesystem detail');
    return original.call(this, filename, ...args);
  };
  try {
    const result = await resolvePermission({ user: user(), moduleKey: 'products', actionKey: 'view', models: modelsFor(activeRegistry()) });
    assert.equal(result.status, 503);
  } finally { fs.readFileSync = original; }
});

test('fails closed when the role record is missing, inactive, inconsistent or unreadable', async () => {
  const registry = activeRegistry();
  for (const role of [null, canonicalRole(registry, 'admin', { active: false }), canonicalRole(registry, 'admin', { registryVersion: 'wrong' })]) {
    const models = { PermissionRegistry: { findOne: async () => registry }, Role: { findOne: async () => role } };
    const result = await resolvePermission({ user: user(), moduleKey: 'products', actionKey: 'view', models });
    assert.equal(result.allowed, false);
    assert.equal(result.status, role?.active === false ? 403 : 503);
  }
  const models = { PermissionRegistry: { findOne: async () => registry }, Role: { findOne: async () => { throw new Error('database unavailable'); } } };
  assert.equal((await resolvePermission({ user: user(), moduleKey: 'products', actionKey: 'view', models })).status, 503);
});

test('admin and manager decisions match the workbook without hierarchy inheritance', async () => {
  const registry = activeRegistry();
  for (const legacyRole of ['Admin', 'Engineer']) {
    const roleKey = legacyRole === 'Admin' ? 'admin' : 'engineer';
    for (const module of MODULES) {
      for (const action of ACTIONS) {
        const result = await resolvePermission({ user: user(legacyRole), moduleKey: module.key, actionKey: action.key, models: modelsFor(registry) });
        assert.equal(result.allowed, getPermissionDecision(registry, roleKey, module.key, action.key), `${roleKey}/${module.key}/${action.key}`);
      }
    }
  }
  for (const module of MODULES) {
    for (const action of ACTIONS) {
      const result = await resolvePermission({ user: user('Admin'), moduleKey: module.key, actionKey: action.key, models: modelsFor(registry) });
      assert.equal(result.allowed, true);
    }
  }
  const manager = await resolvePermission({ user: user('Manager'), moduleKey: 'products', actionKey: 'create', models: modelsFor(registry) });
  assert.equal(manager.status, 403, 'Manager is not a legacy User.role and must not be guessed');
  const salesExecutive = await resolvePermission({ user: user('Engineer'), moduleKey: 'products', actionKey: 'create', models: modelsFor(registry) });
  assert.equal(salesExecutive.allowed, false);
});

test('middleware returns 401, 403 and 503 consistently without exposing registry details', async () => {
  const invoke = async (handler, req) => {
    const state = { statusCode: 200, payload: null, next: false };
    const res = { status(code) { state.statusCode = code; return this; }, json(payload) { state.payload = payload; return this; } };
    await handler(req, res, () => { state.next = true; });
    return state;
  };
  const allowed = createAuthorizeMiddleware(async () => ({ allowed: true, roleKey: 'admin', registryVersion: REGISTRY_VERSION }));
  const denied = createAuthorizeMiddleware(async () => ({ allowed: false, status: 403 }));
  const unavailable = createAuthorizeMiddleware(async () => ({ allowed: false, status: 503, reason: 'internal details' }));

  assert.deepEqual(await invoke(allowed('products', 'view'), {}), { statusCode: 401, payload: { success: false, message: 'Authentication required' }, next: false });
  assert.deepEqual(await invoke(denied('products', 'view'), { user: user() }), { statusCode: 403, payload: { success: false, message: 'Not authorized' }, next: false });
  assert.deepEqual(await invoke(unavailable('products', 'view'), { user: user() }), { statusCode: 503, payload: { success: false, message: 'Authorization service unavailable' }, next: false });
  const allowedState = await invoke(allowed('products', 'view'), { user: user() });
  assert.equal(allowedState.next, true);
});
require('./helpers/mockEmptyPermissionConfiguration');
