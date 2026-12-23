const test = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');
const {
  ACTIONS,
  DEFAULT_WORKBOOK_PATH,
  LEGACY_ROLE_ALIASES,
  MODULES,
  REGISTRY_VERSION,
  ROLES,
  buildRegistryFromWorkbook,
  getPermissionDecision,
  initializeRegistry,
  resolveLegacyRoleKey,
} = require('../services/rbacRegistryService');

const registry = buildRegistryFromWorkbook();

const compactCell = (value) => String(value || '').replace(/\s+/g, '');

test('the workbook registry contains exactly the approved 14 × 30 × 8 matrix', () => {
  assert.equal(registry.version, REGISTRY_VERSION);
  assert.equal(registry.roles.length, 14);
  assert.equal(registry.modules.length, 30);
  assert.equal(registry.actions.length, 8);
  assert.equal(registry.permissions.length, 420);
  assert.equal(registry.permissions.length * registry.actions.length, 3360);
  assert.deepEqual(registry.roles.map((role) => role.key), ROLES.map((role) => role.key));
  assert.deepEqual(registry.modules.map((module) => module.key), MODULES.map((module) => module.key));
  assert.deepEqual(registry.actions.map((action) => action.key), ACTIONS.map((action) => action.key));
});

test('every persisted decision matches the authoritative workbook cell', () => {
  const workbook = XLSX.readFile(DEFAULT_WORKBOOK_PATH);
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets['ERP Permission Matrix'], { header: 1, defval: '' });
  const headers = rows[0].map((value) => String(value).trim());

  MODULES.forEach((module, moduleIndex) => {
    const row = rows[moduleIndex + 1];
    assert.equal(String(row[0]).trim(), module.displayName);
    ROLES.forEach((role, roleIndex) => {
      assert.equal(headers[roleIndex + 1], role.displayName);
      const workbookCell = compactCell(row[roleIndex + 1]);
      ACTIONS.forEach((action) => {
        const expected = new RegExp(`✓${action.workbookCode}(?=✓|✗|$)`).test(workbookCell);
        assert.equal(
          getPermissionDecision(registry, role.key, module.key, action.key),
          expected,
          `${role.key}/${module.key}/${action.key}`
        );
      });
    });
  });
});

test('final owner decisions remain registry metadata without changing permissions', () => {
  assert.equal(registry.policyMetadata.managerScope, 'company_wide');
  assert.equal(registry.policyMetadata.subscriptionManagementModule, 'customer_payments');
  assert.equal(registry.policyMetadata.permissionInheritance, false);

  MODULES.forEach((module) => {
    ACTIONS.forEach((action) => {
      assert.equal(getPermissionDecision(registry, 'admin', module.key, action.key), true);
    });
  });
});

test('the hierarchy does not grant inherited permissions and unknown values default to deny', () => {
  assert.equal(getPermissionDecision(registry, 'sales_manager', 'products', 'create'), true);
  assert.equal(getPermissionDecision(registry, 'sales_executive', 'products', 'create'), false);
  assert.equal(getPermissionDecision(registry, 'unknown_role', 'products', 'view'), false);
  assert.equal(getPermissionDecision(registry, 'admin', 'unknown_module', 'view'), false);
  assert.equal(getPermissionDecision(registry, 'admin', 'products', 'unknown_action'), false);
});

test('only exact legacy aliases are exposed; users are not migrated by the registry', () => {
  assert.deepEqual(LEGACY_ROLE_ALIASES, [
    { legacyRole: 'Super Admin', roleKey: 'super_admin' },
    { legacyRole: 'Admin', roleKey: 'admin' },
    { legacyRole: 'Coordinator', roleKey: 'coordinator' },
    { legacyRole: 'Engineer', roleKey: 'engineer' },
  ]);
  assert.equal(resolveLegacyRoleKey('Admin'), 'admin');
  assert.equal(resolveLegacyRoleKey('Purchase Manager'), null);
  assert.equal(resolveLegacyRoleKey('unknown'), null);
});

const makePersistenceModels = () => {
  const roles = new Map();
  const registries = new Map();
  let userWrites = 0;
  return {
    state: { roles, registries, get userWrites() { return userWrites; } },
    models: {
      Role: {
        async updateOne(filter, update) {
          const existing = roles.get(filter.key);
          const next = existing ? { ...existing } : { ...(update.$setOnInsert || {}) };
          Object.assign(next, update.$set || {});
          roles.set(filter.key, next);
        },
      },
      PermissionRegistry: {
        async findOne(filter) {
          return registries.get(filter.version) || null;
        },
        async findOneAndUpdate(filter, update) {
          const next = { ...(registries.get(filter.version) || {}), ...(update.$set || {}) };
          registries.set(filter.version, next);
          return next;
        },
      },
      User: {
        async updateOne() { userWrites += 1; },
      },
    },
  };
};

test('registry initialization is idempotent and does not change users or legacy assignments', async () => {
  const { models, state } = makePersistenceModels();
  const first = await initializeRegistry({ models });
  const second = await initializeRegistry({ models });

  assert.deepEqual(second, first);
  assert.equal(state.roles.size, 14);
  assert.equal(state.registries.size, 1);
  assert.equal(state.userWrites, 0);
  assert.equal(state.registries.get(REGISTRY_VERSION).permissions.length, 420);
  assert.equal(state.registries.get(REGISTRY_VERSION).policyMetadata.subscriptionManagementModule, 'customer_payments');
});

test('a published registry version cannot be silently replaced by a different workbook', async () => {
  const { models, state } = makePersistenceModels();
  state.registries.set(REGISTRY_VERSION, { source: { checksum: 'different-workbook' } });
  await assert.rejects(() => initializeRegistry({ models }), /already exists with a different workbook checksum/);
  assert.equal(state.roles.size, 0);
});
