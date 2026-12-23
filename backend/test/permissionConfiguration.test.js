const test = require('node:test');
const assert = require('node:assert/strict');
const { buildRegistryFromWorkbook, ROLES, MODULES, ACTIONS, getPermissionDecision } = require('../services/rbacRegistryService');
const { validatedOverrides, decision, validateRecovery } = require('../services/permissionConfigurationService');

test('each workbook action can be independently resolved without changing the baseline', () => {
  const registry = buildRegistryFromWorkbook(); let count = 0;
  for (const role of ROLES) for (const module of MODULES) for (const action of ACTIONS) {
    const baseline = getPermissionDecision(registry, role.key, module.key, action.key);
    const overrides = validatedOverrides([{ roleKey: role.key, moduleKey: module.key, actionKey: action.key, value: !baseline }], registry);
    assert.equal(decision(registry, { overrides }, role.key, module.key, action.key), !baseline);
    assert.equal(getPermissionDecision(registry, role.key, module.key, action.key), baseline); count++;
  }
  assert.equal(count, 3360);
});

test('malformed and duplicate overrides fail closed and recovery permissions remain enabled', () => {
  const registry = buildRegistryFromWorkbook();
  const row = { roleKey: 'engineer', moduleKey: 'ticket_support', actionKey: 'view', value: false };
  for (const input of [[{ ...row, value: 'false' }], [{ ...row, roleKey: 'unknown' }], [row, row], [{ ...row, extra: true }]]) assert.throws(() => validatedOverrides(input, registry));
  for (const [moduleKey, actionKey] of [['role_permission_settings', 'view'], ['role_permission_settings', 'edit'], ['role_permission_settings', 'assign'], ['user_management', 'view'], ['user_management', 'edit']]) {
    const overrides = validatedOverrides([{ roleKey: 'super_admin', moduleKey, actionKey, value: false }], registry);
    assert.throws(() => validateRecovery(registry, { overrides }), /recovery/);
  }
});
