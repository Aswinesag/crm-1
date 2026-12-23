const { loadAuthorizationContext } = require('../services/authorizationService');
const { ASSIGNABLE_ROLES } = require('../services/roleAvailabilityService');
const { resourceAccessProfile, resolveScopePolicy } = require('../services/resourceScopeService');
const Role = require('../models/Role');
const Revision = require('../models/PermissionRevision');
const { decision, publish } = require('../services/permissionConfigurationService');
const { resolveRoleKey } = require('../services/rbacRegistryService');

const failure = (res, status) => res.status(status === 401 ? 401 : status === 403 ? 403 : 503)
  .json({ success: false, message: status === 403 ? 'Not authorized' : status === 401 ? 'Authentication required' : 'Authorization service unavailable' });

const effectivePermissions = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const context = await loadAuthorizationContext({ user: req.user });
  if (!context.allowed) return failure(res, context.status);
  const { registry, role, configuration } = context;
  let assignableRoles = [];
  if (decision(registry, configuration, role.key, 'role_permission_settings', 'assign') && resolveScopePolicy(req.user, 'user_directory').policy === 'company_wide') {
    try {
      const targets = await Promise.all(ASSIGNABLE_ROLES.map((key) => Role.findOne({ key })));
      assignableRoles = ASSIGNABLE_ROLES.filter((key, index) => {
        const target = targets[index]; const baseline = registry.roles.find((item) => item.key === key);
        return target?.active === true && baseline && target.registryVersion === registry.version && target.sourceChecksum === registry.source.checksum && target.displayName === baseline.displayName && target.parentRoleKey === baseline.parentRoleKey;
      });
    } catch (_) { return failure(res, 503); }
  }
  const accessProfile = resourceAccessProfile(req.user);
  const inventoryScope = accessProfile === 'personal' ? 'warehouse_membership'
    : resolveScopePolicy(req.user, 'inventory').policy === 'company_wide' ? 'company_wide' : 'unavailable';
  return res.json({ success: true, data: {
    version: registry.version,
    configurationVersion: configuration.version,
    role: { key: role.key, displayName: role.displayName },
    accessProfile,
    inventoryScope,
    assignableRoles,
    roles: registry.roles.map((item) => ({ key: item.key, displayName: item.displayName })),
    modules: registry.modules.map((module) => ({ key: module.key, displayName: module.displayName })),
    actions: registry.actions.map((action) => ({ key: action.key, displayName: action.displayName })),
    permissions: registry.modules.map((module) => ({ moduleKey: module.key, decisions: Object.fromEntries(registry.actions.map((action) => [action.key, decision(registry, configuration, role.key, module.key, action.key)])) })),
  } });
};

const permissionMatrix = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const context = await loadAuthorizationContext({ user: req.user });
  if (!context.allowed) return failure(res, context.status);
  const { registry, role, configuration } = context;
  // Repeat the check against this exact validated snapshot, not client input.
  if (!decision(registry, configuration, role.key, 'role_permission_settings', 'view')) return failure(res, 403);
  return res.json({ success: true, data: {
    version: registry.version,
    configurationVersion: configuration.version,
    overrides: configuration.overrides,
    roles: registry.roles.map((item) => ({ key: item.key, displayName: item.displayName })),
    modules: registry.modules.map((item) => ({ key: item.key, displayName: item.displayName })),
    actions: registry.actions.map((item) => ({ key: item.key, displayName: item.displayName })),
    permissions: registry.permissions.map((item) => ({ roleKey: item.roleKey, moduleKey: item.moduleKey, decisions: Object.fromEntries(registry.actions.map((action) => [action.key, decision(registry, configuration, item.roleKey, item.moduleKey, action.key)])) })),
  } });
};

const readConfiguration = (kind) => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const context = await loadAuthorizationContext({ user: req.user });
  if (!context.allowed) return failure(res, context.status);
  try {
    if (kind === 'baseline') return res.json({ success: true, data: { version: context.registry.version, checksum: context.registry.source.checksum, permissions: context.registry.permissions } });
    if (kind === 'overrides') return res.json({ success: true, data: context.configuration });
    if (kind === 'history' || kind === 'audit') {
      if (Object.keys(req.query).some((key) => !['page', 'limit'].includes(key) || typeof req.query[key] !== 'string')) return res.status(400).json({ success: false, message: 'Invalid history filter' });
      const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1), limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
      const [data, totalRecords] = await Promise.all([Revision.find({}).select(kind === 'audit' ? '_id previousVersion actor operation createdAt changes' : '_id previousVersion actor operation createdAt').sort({ _id: -1 }).skip((page - 1) * limit).limit(limit).lean(), Revision.countDocuments({})]);
      return res.json({ success: true, data, totalRecords, currentPage: page, totalPages: Math.max(1, Math.ceil(totalRecords / limit)) });
    }
    if (!/^\d+$/.test(req.params.version || '')) return res.status(400).json({ success: false, message: 'Invalid configuration version' });
    const version = Number(req.params.version);
    if (!Number.isSafeInteger(version)) return res.status(400).json({ success: false, message: 'Invalid configuration version' });
    if (version === 0) return res.json({ success: true, data: { _id: 0, overrides: [] } });
    const data = await Revision.findById(version).lean();
    return data ? res.json({ success: true, data }) : res.status(404).json({ success: false, message: 'Configuration version not found' });
  } catch (_) { return failure(res, 503); }
};
const writeConfiguration = (operation) => async (req, res) => {
  const required = operation === 'update' ? ['expectedVersion', 'roleKey', 'changes'] : operation === 'reset' ? ['expectedVersion', 'roleKey'] : ['expectedVersion', 'rollbackVersion'];
  if (!req.body || Array.isArray(req.body) || Object.keys(req.body).length !== required.length || required.some((key) => !Object.hasOwn(req.body, key))) return res.status(400).json({ success: false, message: 'Invalid permission request' });
  const context = await loadAuthorizationContext({ user: req.user });
  if (!context.allowed) return failure(res, context.status);
  try {
    const result = await publish({ registry: context.registry, actor: req.user, actorRole: resolveRoleKey(req.user.role), operation, expectedVersion: req.body.expectedVersion, targetRole: req.body.roleKey, requested: req.body.changes, rollbackVersion: req.body.rollbackVersion });
    for (const role of result.roles) req.app?.get('socketSecurity')?.revokeRole?.(role);
    return res.json({ success: true, data: result });
  } catch (error) { return res.status(error.statusCode || 503).json({ success: false, message: error.statusCode ? error.message : 'Permission update unavailable' }); }
};
module.exports = { effectivePermissions, permissionMatrix, readConfiguration, writeConfiguration };
