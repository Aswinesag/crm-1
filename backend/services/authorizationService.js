const Role = require('../models/Role');
const PermissionRegistry = require('../models/PermissionRegistry');
const fs = require('fs');
const crypto = require('crypto');
const {
  ACTIONS,
  DEFAULT_WORKBOOK_PATH,
  LEGACY_ROLE_ALIASES,
  MODULES,
  REGISTRY_VERSION,
  ROLES,
  buildRegistryFromWorkbook,
  resolveRoleKey,
} = require('./rbacRegistryService');
const { isRuntimeRoleSupported } = require('./roleAvailabilityService');
const { loadConfiguration, decision } = require('./permissionConfigurationService');

const unavailable = () => ({ allowed: false, status: 503, reason: 'registry_unavailable' });
const forbidden = () => ({ allowed: false, status: 403, reason: 'permission_denied' });
const unauthenticated = () => ({ allowed: false, status: 401, reason: 'authentication_required' });

const sameEntries = (actual, expected, fields) => {
  if (!Array.isArray(actual) || actual.length !== expected.length) return false;
  return actual.every((entry, index) => fields.every((field) => entry?.[field] === expected[index][field]));
};

// The checksum is recomputed from the authoritative workbook, not trusted from
// the database. Reparse only when its bytes change; a missing or invalid
// workbook fails closed rather than accepting an unverified registry.
let referenceCache;
const workbookReference = () => {
  const checksum = crypto.createHash('sha256').update(fs.readFileSync(DEFAULT_WORKBOOK_PATH)).digest('hex');
  if (referenceCache?.checksum === checksum) return referenceCache;
  const registry = buildRegistryFromWorkbook();
  if (registry.source.checksum !== checksum) throw new Error('Workbook changed during validation');
  referenceCache = {
    checksum,
    workbookFile: registry.source.workbookFile,
    permissions: new Map(registry.permissions.map((entry) => [`${entry.roleKey}:${entry.moduleKey}`, entry.decisions])),
  };
  return referenceCache;
};

// A registry is only usable when it is the approved complete snapshot. This
// service deliberately has no hierarchy fallback or privileged-role bypass.
const isUsableRegistry = (registry) => {
  if (!registry || registry.active !== true || registry.version !== REGISTRY_VERSION) return false;
  let reference;
  try { reference = workbookReference(); } catch (_) { return false; }
  if (registry.source?.checksum !== reference.checksum || registry.source?.workbookFile !== reference.workbookFile) return false;
  if (!sameEntries(registry.roles, ROLES, ['key', 'displayName', 'parentRoleKey'])) return false;
  if (!sameEntries(registry.modules, MODULES, ['key', 'displayName'])) return false;
  if (!sameEntries(registry.actions, ACTIONS, ['key', 'displayName'])) return false;
  if (!sameEntries(registry.legacyRoleAliases, LEGACY_ROLE_ALIASES, ['legacyRole', 'roleKey'])) return false;
  if (registry.policyMetadata?.managerScope !== 'company_wide'
    || registry.policyMetadata?.subscriptionManagementModule !== 'customer_payments'
    || registry.policyMetadata?.permissionInheritance !== false) return false;
  if (!Array.isArray(registry.permissions) || registry.permissions.length !== 420) return false;

  const combinations = new Set();
  for (const permission of registry.permissions) {
    if (!ROLES.some((role) => role.key === permission?.roleKey)
      || !MODULES.some((module) => module.key === permission?.moduleKey)) return false;
    const combination = `${permission.roleKey}:${permission.moduleKey}`;
    if (combinations.has(combination)) return false;
    combinations.add(combination);
    const decisions = typeof permission.decisions?.toObject === 'function' ? permission.decisions.toObject() : permission.decisions;
    if (!decisions || Object.keys(decisions).length !== ACTIONS.length
      || !ACTIONS.every((action) => typeof decisions[action.key] === 'boolean')) return false;
    const approved = reference.permissions.get(combination);
    if (!approved || !ACTIONS.every((action) => permission.decisions[action.key] === approved[action.key])) return false;
  }
  return combinations.size === 420;
};

const loadAuthorizationContext = async ({ user, models = { Role, PermissionRegistry }, configurationLoader = loadConfiguration } = {}) => {
  if (!user?._id || user.userDeleted === true || user.isWork === false) return unauthenticated();

  let registry;
  try {
    registry = await models.PermissionRegistry.findOne({ version: REGISTRY_VERSION });
  } catch (_) {
    return unavailable();
  }

  if (!isUsableRegistry(registry)) return unavailable();

  const roleKey = resolveRoleKey(user.role);
  // Unapproved roles cannot safely reach action-only routes until their
  // resource-scope policies are implemented and enforced.
  if (!roleKey || !isRuntimeRoleSupported(user.role)) return forbidden();

  let role;
  try {
    role = await models.Role.findOne({ key: roleKey });
  } catch (_) {
    return unavailable();
  }

  const registryRole = registry.roles.find((entry) => entry.key === roleKey);
  if (!role || !registryRole) return unavailable();
  if (role.active !== true) return forbidden();
  if (role.registryVersion !== registry.version
    || role.sourceChecksum !== registry.source.checksum
    || role.displayName !== registryRole.displayName
    || role.parentRoleKey !== registryRole.parentRoleKey) return unavailable();

  let configuration;
  try { configuration = await configurationLoader(registry); } catch (_) { return unavailable(); }
  return { allowed: true, status: 200, role, registry, configuration };
};

const resolvePermission = async ({ user, moduleKey, actionKey, models, configurationLoader } = {}) => {
  if (!user?._id || user.userDeleted === true || user.isWork === false) return unauthenticated();
  if (typeof moduleKey !== 'string' || typeof actionKey !== 'string') return forbidden();
  const context = await loadAuthorizationContext({ user, models, configurationLoader });
  if (!context.allowed) return context;
  const { role, registry, configuration } = context;

  const allowed = decision(registry, configuration, role.key, moduleKey, actionKey);
  if (!allowed) return forbidden();

  return {
    allowed: true,
    status: 200,
    reason: 'allowed',
    roleKey: role.key,
    registryVersion: registry.version,
    configurationVersion: configuration.version,
    // This is metadata for a later resource-scope layer; it grants nothing by itself.
    organizationalScope: role.key === 'manager' ? registry.policyMetadata.managerScope : null,
  };
};

module.exports = { isUsableRegistry, loadAuthorizationContext, resolvePermission };
