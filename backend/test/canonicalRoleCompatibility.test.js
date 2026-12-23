// Unit-only: all authorization models are in-memory stubs; no database access.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const XLSX = require('xlsx');
const User = require('../models/User');
const { ROLES, ACTIONS, MODULES, LEGACY_ROLE_ALIASES, DEFAULT_WORKBOOK_PATH, resolveRoleKey, resolveLegacyRoleKey, buildRegistryFromWorkbook, getPermissionDecision } = require('../services/rbacRegistryService');
const { ASSIGNABLE_ROLES, isAssignableRole, isRuntimeRoleSupported } = require('../services/roleAvailabilityService');
const { resolvePermission } = require('../services/authorizationService');
const { activeSuperAdmin, assertNotLastActiveSuperAdmin, requestedRoleKey } = require('../services/userAdministrationService');
const { scopeForResource } = require('../services/resourceScopeService');

const registry = { ...buildRegistryFromWorkbook(), active: true };
const models = {
  PermissionRegistry: { findOne: async () => registry },
  Role: { findOne: async ({ key }) => ({ ...registry.roles.find((role) => role.key === key), active: true, registryVersion: registry.version, sourceChecksum: registry.source.checksum }) },
};
const user = (role) => ({ _id: '507f1f77bcf86cd799439011', role, userDeleted: false, isWork: true });

test('schema and exact resolver accept 14 keys plus 4 legacy labels without normalization', () => {
  const values = [...ROLES.map((role) => role.key), ...LEGACY_ROLE_ALIASES.map((alias) => alias.legacyRole)];
  assert.equal(new Set(values).size, 18);
  for (const value of values) {
    assert.equal(new User({ role: value }).validateSync('role'), undefined);
    assert.ok(resolveRoleKey(value));
  }
  for (const alias of LEGACY_ROLE_ALIASES) assert.equal(resolveRoleKey(alias.legacyRole), alias.roleKey);
  assert.equal(resolveLegacyRoleKey('admin'), null, 'legacy resolver retains its old contract');
  for (const invalid of [undefined, null, {}, [], 123, 'ADMIN', ' Admin', 'Super admin', 'Sales Manager', 'unknown']) assert.equal(resolveRoleKey(invalid), null);
});

test('all canonical roles and exact legacy aliases are valid; unknown roles fail closed', () => {
  assert.equal(ASSIGNABLE_ROLES.length, 14);
  for (const role of ASSIGNABLE_ROLES) { assert.equal(isAssignableRole(role), true); assert.equal(isRuntimeRoleSupported(role), true); assert.ok(requestedRoleKey(role)); }
  for (const role of ROLES.filter((item) => !ASSIGNABLE_ROLES.includes(item.key))) {
    assert.equal(isAssignableRole(role.key), false); assert.equal(isRuntimeRoleSupported(role.key), false);
    assert.throws(() => requestedRoleKey(role.key), /Invalid role/);
  }
  assert.equal(scopeForResource(user('engineer'), 'lead').engineer_id.toString(), user('engineer')._id);
  assert.equal(scopeForResource(user('sales_executive'), 'lead').$or.length, 2);
  assert.equal(isRuntimeRoleSupported('sales_executive'), true);
  for (const invalid of ['unknown', 'Manager', null]) { assert.equal(isAssignableRole(invalid), false); assert.equal(isRuntimeRoleSupported(invalid), false); }
});

test('all 3360 registry decisions exactly match workbook cells without inheritance', () => {
  const workbook = XLSX.read(fs.readFileSync(DEFAULT_WORKBOOK_PATH), { type: 'buffer' });
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets['ERP Permission Matrix'], { header: 1, defval: '' });
  let checked = 0;
  for (let m = 0; m < MODULES.length; m++) for (let r = 0; r < ROLES.length; r++) for (const action of ACTIONS) {
    const cell = String(rows[m + 1][r + 1]).replace(/\s+/g, '');
    const match = cell.match(new RegExp(`[✓✗]${action.workbookCode}(?=✓|✗|$)`, 'g'));
    assert.equal(match?.length, 1);
    assert.equal(getPermissionDecision(registry, ROLES[r].key, MODULES[m].key, action.key), match[0][0] === '✓');
    checked++;
  }
  assert.equal(checked, 3360);
});

test('supported canonical and legacy roles receive identical exact workbook decisions', async () => {
  for (const alias of LEGACY_ROLE_ALIASES) for (const module of MODULES) for (const action of ACTIONS) {
    const input = { moduleKey: module.key, actionKey: action.key, models };
    const legacy = await resolvePermission({ ...input, user: user(alias.legacyRole) });
    const canonical = await resolvePermission({ ...input, user: user(alias.roleKey) });
    const expected = getPermissionDecision(registry, alias.roleKey, module.key, action.key);
    assert.equal(legacy.allowed, expected); assert.equal(canonical.allowed, expected);
  }
  for (const role of ROLES.filter((item) => !isRuntimeRoleSupported(item.key))) {
    assert.equal((await resolvePermission({ user: user(role.key), moduleKey: 'leads', actionKey: 'view', models })).status, 403);
  }
});

test('Super Admin guard recognizes and counts both representations once', async () => {
  for (const role of ['Super Admin', 'super_admin']) assert.equal(activeSuperAdmin(user(role)), true);
  assert.equal(activeSuperAdmin({ ...user('super_admin'), isWork: false }), false);
  let query;
  const UserModel = { countDocuments: (filter) => { query = filter; return Promise.resolve(1); } };
  await assert.rejects(() => assertNotLastActiveSuperAdmin({ user: user('super_admin'), UserModel }), /last active Super Admin/);
  assert.deepEqual(query.role.$in, ['Super Admin', 'super_admin']);
  assert.deepEqual(query.$expr, { $eq: [{ $type: '$role' }, 'string'] });
});
require('./helpers/mockEmptyPermissionConfiguration');
