const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const Role = require('../models/Role');
const PermissionRegistry = require('../models/PermissionRegistry');

const REGISTRY_VERSION = 'rbac-workbook-v1';
const WORKBOOK_FILE = 'ERP_Roles_Permissions_Matrix.xlsx';
const DEFAULT_WORKBOOK_PATH = path.resolve(__dirname, '..', '..', WORKBOOK_FILE);

const ACTIONS = [
  { key: 'view', displayName: 'View', workbookCode: 'V' },
  { key: 'create', displayName: 'Create', workbookCode: 'C' },
  { key: 'edit', displayName: 'Edit', workbookCode: 'E' },
  { key: 'delete', displayName: 'Delete', workbookCode: 'D' },
  { key: 'approve', displayName: 'Approve', workbookCode: 'A' },
  { key: 'submit', displayName: 'Submit', workbookCode: 'S' },
  { key: 'assign', displayName: 'Assign', workbookCode: 'AS' },
  { key: 'export', displayName: 'Export / Print / Download', workbookCode: 'X' },
];

// Hierarchy records organizational reporting only. It never changes a
// permission decision and therefore cannot create inherited permissions.
const ROLES = [
  { key: 'super_admin', displayName: 'SUPER ADMIN', parentRoleKey: null },
  { key: 'admin', displayName: 'ADMIN', parentRoleKey: 'super_admin' },
  { key: 'manager', displayName: 'MANAGER', parentRoleKey: 'admin' },
  { key: 'sales_manager', displayName: 'SALES MANAGER', parentRoleKey: 'admin' },
  { key: 'sales_executive', displayName: 'SALES EXECUTIVE', parentRoleKey: 'sales_manager' },
  { key: 'purchase_manager', displayName: 'PURCHASE MANAGER', parentRoleKey: 'admin' },
  { key: 'purchase_executive', displayName: 'PURCHASE EXECUTIVE', parentRoleKey: 'purchase_manager' },
  { key: 'production_manager', displayName: 'PRODUCTION MANAGER', parentRoleKey: 'admin' },
  { key: 'engineer', displayName: 'ENGINEER', parentRoleKey: 'production_manager' },
  { key: 'inventory_store_manager', displayName: 'INVENTORY / STORE MANAGER', parentRoleKey: 'admin' },
  { key: 'accounts_finance', displayName: 'ACCOUNTS / FINANCE', parentRoleKey: 'admin' },
  { key: 'dispatch_logistics', displayName: 'DISPATCH / LOGISTICS', parentRoleKey: 'admin' },
  { key: 'ticket_support_product_developer', displayName: 'TICKET SUPPORT / PRODUCT DEVELOPER', parentRoleKey: 'admin' },
  { key: 'coordinator', displayName: 'COORDINATOR', parentRoleKey: 'admin' },
];

const MODULES = [
  { key: 'dashboard', displayName: 'Dashboard' },
  { key: 'products', displayName: 'Products' },
  { key: 'product_categories', displayName: 'Product Categories' },
  { key: 'customers', displayName: 'Customers' },
  { key: 'suppliers', displayName: 'Suppliers' },
  { key: 'leads', displayName: 'Leads' },
  { key: 'quotations', displayName: 'Quotations' },
  { key: 'sales_orders', displayName: 'Sales Orders' },
  { key: 'purchase_requests', displayName: 'Purchase Requests' },
  { key: 'purchase_orders', displayName: 'Purchase Orders' },
  { key: 'goods_receipt_grn', displayName: 'Goods Receipt / GRN' },
  { key: 'inventory_stock', displayName: 'Inventory / Stock' },
  { key: 'stock_transfer', displayName: 'Stock Transfer' },
  { key: 'stock_adjustment', displayName: 'Stock Adjustment' },
  { key: 'warehouse_store', displayName: 'Warehouse / Store' },
  { key: 'production', displayName: 'Production' },
  { key: 'production_planning', displayName: 'Production Planning' },
  { key: 'work_orders', displayName: 'Work Orders' },
  { key: 'bom_engineering', displayName: 'BOM / Engineering' },
  { key: 'dispatch', displayName: 'Dispatch' },
  { key: 'invoices', displayName: 'Invoices' },
  { key: 'customer_payments', displayName: 'Customer Payments' },
  { key: 'supplier_bills', displayName: 'Supplier Bills' },
  { key: 'supplier_payments', displayName: 'Supplier Payments' },
  { key: 'reports', displayName: 'Reports' },
  { key: 'ticket_support', displayName: 'Ticket / Support' },
  { key: 'audit_log', displayName: 'Audit Log' },
  { key: 'user_management', displayName: 'User Management' },
  { key: 'role_permission_settings', displayName: 'Role & Permission Settings' },
  { key: 'system_settings', displayName: 'System Settings' },
];

// These are aliases only. Existing User.role values remain unchanged in Phase 3.2.
const LEGACY_ROLE_ALIASES = [
  { legacyRole: 'Super Admin', roleKey: 'super_admin' },
  { legacyRole: 'Admin', roleKey: 'admin' },
  { legacyRole: 'Coordinator', roleKey: 'coordinator' },
  { legacyRole: 'Engineer', roleKey: 'engineer' },
];

const WORKSHEETS = {
  matrix: 'ERP Permission Matrix',
  legend: 'Permission Legend',
  hierarchy: 'Role Hierarchy',
};

const normalize = (value) => String(value || '').trim();
const normalizeCell = (value) => normalize(value).replace(/\s+/g, '');
const sameSequence = (actual, expected) => actual.length === expected.length && actual.every((value, index) => value === expected[index]);

const fail = (message) => {
  const error = new Error(`Invalid RBAC workbook: ${message}`);
  error.name = 'RbacWorkbookValidationError';
  throw error;
};

const asRows = (workbook, name) => {
  const sheet = workbook.Sheets[name];
  if (!sheet) fail(`missing worksheet '${name}'`);
  return XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' })
    .map((row) => row.map(normalize))
    .filter((row) => row.some((value) => value !== ''));
};

const decisionFromCell = (cell, action) => {
  const compact = normalizeCell(cell);
  const allow = new RegExp(`✓${action.workbookCode}(?=✓|✗|$)`, 'g');
  const deny = new RegExp(`✗${action.workbookCode}(?=✓|✗|$)`, 'g');
  const allowed = compact.match(allow) || [];
  const denied = compact.match(deny) || [];
  if (allowed.length + denied.length !== 1) {
    fail(`invalid ${action.workbookCode} decision '${cell}'`);
  }
  return allowed.length === 1;
};

const validateLegend = (workbook) => {
  const legend = asRows(workbook, WORKSHEETS.legend);
  const actual = new Map(
    legend.slice(1)
      .filter((row) => row[0] && row[1])
      .map((row) => [normalizeCell(row[0]), normalize(row[1])])
  );
  ACTIONS.forEach((action) => {
    const key = `✓${action.workbookCode}`;
    if (actual.get(key) !== action.displayName) fail(`permission legend is missing or changes '${key}'`);
  });
  if (actual.get('✗') !== 'Permission not granted') fail('permission legend is missing the deny marker');
};

const validateHierarchy = (workbook) => {
  const hierarchySheet = workbook.Sheets[WORKSHEETS.hierarchy];
  if (!hierarchySheet) fail(`missing worksheet '${WORKSHEETS.hierarchy}'`);
  // Do not trim rows here: the workbook's leading spaces encode its tree depth.
  const hierarchy = XLSX.utils.sheet_to_json(hierarchySheet, { header: 1, defval: '' })
    .filter((row) => row.some((value) => normalize(value) !== ''))
    .slice(1)
    .map((row) => String(row[0] || ''));
  const actualRoles = hierarchy.map((value) => {
    const label = value.replace(/^[^A-Z]+/, '');
    const role = ROLES.find((entry) => entry.displayName === label);
    if (!role) fail(`unknown hierarchy row '${value}'`);
    return {
      role,
      // Excel stores the tree drawing as text. Its space indentation is enough
      // to reconstruct parent relationships without granting inheritance.
      indentation: (value.slice(0, value.indexOf(label)).match(/ /g) || []).length,
    };
  });
  const expectedRoleNames = ROLES.map((role) => role.displayName);
  if (!sameSequence(actualRoles.map((entry) => entry.role.displayName), expectedRoleNames)) {
    fail('role hierarchy order does not match the approved workbook hierarchy');
  }

  const indentationLevels = [...new Set(actualRoles.map((entry) => entry.indentation))].sort((left, right) => left - right);
  const rolesByLevel = [];
  actualRoles.forEach(({ role, indentation }) => {
    const level = indentationLevels.indexOf(indentation);
    const parentRoleKey = level === 0 ? null : rolesByLevel[level - 1];
    if (role.parentRoleKey !== parentRoleKey) fail(`hierarchy parent for '${role.displayName}' does not match the workbook`);
    rolesByLevel[level] = role.key;
    rolesByLevel.length = level + 1;
  });
};

const parseMatrix = (workbook) => {
  const matrix = asRows(workbook, WORKSHEETS.matrix);
  const header = matrix[0];
  const expectedRoleNames = ROLES.map((role) => role.displayName);
  if (normalize(header[0]) !== 'Module') fail('matrix header must start with Module');
  if (!sameSequence(header.slice(1), expectedRoleNames)) fail('matrix role columns do not match the approved roles');

  const moduleRows = matrix.slice(1);
  const expectedModuleNames = MODULES.map((module) => module.displayName);
  if (!sameSequence(moduleRows.map((row) => row[0]), expectedModuleNames)) fail('matrix modules do not match the approved modules');

  const permissions = [];
  moduleRows.forEach((row, moduleIndex) => {
    if (row.length < ROLES.length + 1) fail(`module '${row[0]}' has incomplete role cells`);
    ROLES.forEach((role, roleIndex) => {
      const decisions = Object.fromEntries(
        ACTIONS.map((action) => [action.key, decisionFromCell(row[roleIndex + 1], action)])
      );
      permissions.push({ roleKey: role.key, moduleKey: MODULES[moduleIndex].key, decisions });
    });
  });
  return permissions;
};

const validateRegistry = (registry) => {
  if (registry.roles.length !== 14 || registry.modules.length !== 30 || registry.actions.length !== 8) {
    fail('registry cardinality is not 14 roles, 30 modules and 8 actions');
  }
  if (registry.permissions.length !== 420) fail('registry does not contain 420 role-module combinations');
  const uniqueCombinations = new Set(registry.permissions.map((permission) => `${permission.roleKey}:${permission.moduleKey}`));
  if (uniqueCombinations.size !== 420) fail('registry contains duplicate role-module combinations');
  registry.permissions.forEach((permission) => {
    ACTIONS.forEach((action) => {
      if (typeof permission.decisions[action.key] !== 'boolean') fail(`permission ${permission.roleKey}/${permission.moduleKey} lacks ${action.key}`);
    });
  });
  if (registry.permissions.length * registry.actions.length !== 3360) fail('registry does not contain 3,360 permission decisions');
};

const buildRegistryFromWorkbook = ({ workbookPath = DEFAULT_WORKBOOK_PATH } = {}) => {
  if (!fs.existsSync(workbookPath)) fail(`workbook was not found at '${workbookPath}'`);
  const contents = fs.readFileSync(workbookPath);
  const workbook = XLSX.read(contents, { type: 'buffer' });
  validateLegend(workbook);
  validateHierarchy(workbook);
  const registry = {
    version: REGISTRY_VERSION,
    source: {
      workbookFile: path.basename(workbookPath),
      checksum: crypto.createHash('sha256').update(contents).digest('hex'),
    },
    roles: ROLES.map(({ key, displayName, parentRoleKey }) => ({ key, displayName, parentRoleKey })),
    modules: MODULES.map(({ key, displayName }) => ({ key, displayName })),
    actions: ACTIONS.map(({ key, displayName }) => ({ key, displayName })),
    permissions: parseMatrix(workbook),
    legacyRoleAliases: LEGACY_ROLE_ALIASES.map((entry) => ({ ...entry })),
    policyMetadata: {
      managerScope: 'company_wide',
      subscriptionManagementModule: 'customer_payments',
      permissionInheritance: false,
    },
  };
  validateRegistry(registry);
  return registry;
};

const getPermissionDecision = (registry, roleKey, moduleKey, actionKey) => {
  if (!registry || !ACTIONS.some((action) => action.key === actionKey)) return false;
  const decision = registry.permissions?.find((entry) => entry.roleKey === roleKey && entry.moduleKey === moduleKey);
  return decision?.decisions?.[actionKey] === true;
};

const resolveLegacyRoleKey = (legacyRole) => {
  const match = LEGACY_ROLE_ALIASES.find((entry) => entry.legacyRole === legacyRole);
  return match?.roleKey || null;
};

// Exact identities only: no trimming, case-folding or display-name fallback.
const resolveRoleKey = (value) => {
  if (typeof value !== 'string') return null;
  return ROLES.some((role) => role.key === value) ? value : resolveLegacyRoleKey(value);
};

const initializeRegistry = async ({ workbookPath = DEFAULT_WORKBOOK_PATH, models = { Role, PermissionRegistry } } = {}) => {
  const registry = buildRegistryFromWorkbook({ workbookPath });
  const { Role: RoleModel, PermissionRegistry: RegistryModel } = models;
  if (!RoleModel || !RegistryModel) throw new TypeError('Role and PermissionRegistry models are required');

  if (typeof RoleModel.init === 'function') await RoleModel.init();
  if (typeof RegistryModel.init === 'function') await RegistryModel.init();

  const existingRegistry = await RegistryModel.findOne({ version: registry.version });
  if (existingRegistry?.source?.checksum && existingRegistry.source.checksum !== registry.source.checksum) {
    throw new Error(`RBAC registry version '${registry.version}' already exists with a different workbook checksum`);
  }

  for (const role of registry.roles) {
    await RoleModel.updateOne(
      { key: role.key },
      {
        $set: {
          displayName: role.displayName,
          parentRoleKey: role.parentRoleKey,
          registryVersion: registry.version,
          sourceChecksum: registry.source.checksum,
        },
        $setOnInsert: { key: role.key, active: true },
      },
      { upsert: true, setDefaultsOnInsert: true }
    );
  }

  await RegistryModel.findOneAndUpdate(
    { version: registry.version },
    { $set: registry, $setOnInsert: { active: true } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  return {
    version: registry.version,
    sourceChecksum: registry.source.checksum,
    roles: registry.roles.length,
    modules: registry.modules.length,
    actions: registry.actions.length,
    roleModuleCombinations: registry.permissions.length,
    permissionDecisions: registry.permissions.length * registry.actions.length,
  };
};

module.exports = {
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
  resolveRoleKey,
};
