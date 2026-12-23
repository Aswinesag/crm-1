const mongoose = require('mongoose');
const Configuration = require('../models/PermissionConfiguration');
const Revision = require('../models/PermissionRevision');
const User = require('../models/User');
const Role = require('../models/Role');
const { sessionVersionOf } = require('../utils/authSession');
const { ROLES, MODULES, ACTIONS, LEGACY_ROLE_ALIASES, getPermissionDecision, REGISTRY_VERSION } = require('./rbacRegistryService');

const keys = (entry) => `${entry.roleKey}:${entry.moduleKey}:${entry.actionKey}`;
const roleKeys = new Set(ROLES.map((item) => item.key));
const moduleKeys = new Set(MODULES.map((item) => item.key));
const actionKeys = new Set(ACTIONS.map((item) => item.key));
const statusError = (status, message) => Object.assign(new Error(message), { statusCode: status });
const strictObject = (obj, names) => obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).length === names.length && names.every((key) => Object.hasOwn(obj, key));

const validatedOverrides = (input, registry) => {
  if (!Array.isArray(input) || input.length > 3360) throw statusError(503, 'Permission configuration unavailable');
  const seen = new Set();
  return input.map((item) => {
    const row = typeof item?.toObject === 'function' ? item.toObject() : item;
    if (!strictObject(row, ['roleKey', 'moduleKey', 'actionKey', 'value']) || !roleKeys.has(row.roleKey) || !moduleKeys.has(row.moduleKey) || !actionKeys.has(row.actionKey) || typeof row.value !== 'boolean' || row.value === getPermissionDecision(registry, row.roleKey, row.moduleKey, row.actionKey) || seen.has(keys(row))) throw statusError(503, 'Permission configuration unavailable');
    seen.add(keys(row)); return { roleKey: row.roleKey, moduleKey: row.moduleKey, actionKey: row.actionKey, value: row.value };
  });
};
const loadConfiguration = async (registry, { session } = {}) => {
  let query = Configuration.findById('active'); if (session) query = query.session(session);
  const document = await query.lean();
  if (!document) return { version: 0, overrides: [] };
  if (!Number.isSafeInteger(document.version) || document.version < 1 || document.registryVersion !== REGISTRY_VERSION || document.baselineChecksum !== registry.source.checksum) throw statusError(503, 'Permission configuration unavailable');
  const result = { version: document.version, overrides: validatedOverrides(document.overrides, registry) };
  validateRecovery(registry, result);
  return result;
};
const decision = (registry, config, roleKey, moduleKey, actionKey) => {
  if (!roleKeys.has(roleKey) || !moduleKeys.has(moduleKey) || !actionKeys.has(actionKey)) return false;
  const found = config.overrides.find((entry) => entry.roleKey === roleKey && entry.moduleKey === moduleKey && entry.actionKey === actionKey);
  return found ? found.value : getPermissionDecision(registry, roleKey, moduleKey, actionKey);
};
const validateRecovery = (registry, config) => {
  for (const [moduleKey, actions] of [['role_permission_settings', ['view', 'edit', 'assign']], ['user_management', ['view', 'edit']]]) for (const action of actions) {
    if (!decision(registry, config, 'super_admin', moduleKey, action)) throw statusError(409, 'Super Admin recovery permissions must remain enabled');
  }
};
const changedRoles = (changes) => [...new Set(changes.map((change) => change.roleKey))];

const publish = async ({ registry, actor, actorRole, operation, expectedVersion, requested, targetRole, rollbackVersion }) => {
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw statusError(400, 'Invalid configuration version');
  if (!['update', 'reset', 'rollback'].includes(operation)) throw statusError(400, 'Invalid operation');
  if ((operation === 'update' || operation === 'reset') && !roleKeys.has(targetRole)) throw statusError(400, 'Invalid role');
  if (operation === 'update' && (!Array.isArray(requested) || !requested.length || requested.length > 240)) throw statusError(400, 'Invalid changes');
  if (operation === 'rollback' && (!Number.isSafeInteger(rollbackVersion) || rollbackVersion < 0)) throw statusError(400, 'Invalid rollback version');
  const session = await mongoose.startSession(); let output;
  try {
    await session.withTransaction(async () => {
      const current = await loadConfiguration(registry, { session });
      if (current.version !== expectedVersion) throw statusError(409, 'Configuration changed; reload before saving');
      let next = current.overrides.map((row) => ({ ...row }));
      if (operation === 'update') {
        const seen = new Set();
        for (const row of requested) {
          if (!strictObject(row, ['moduleKey', 'actionKey', 'value']) || !moduleKeys.has(row.moduleKey) || !actionKeys.has(row.actionKey) || typeof row.value !== 'boolean' || seen.has(`${row.moduleKey}:${row.actionKey}`)) throw statusError(400, 'Invalid or duplicate permission change');
          seen.add(`${row.moduleKey}:${row.actionKey}`);
          next = next.filter((entry) => !(entry.roleKey === targetRole && entry.moduleKey === row.moduleKey && entry.actionKey === row.actionKey));
          if (row.value !== getPermissionDecision(registry, targetRole, row.moduleKey, row.actionKey)) next.push({ roleKey: targetRole, moduleKey: row.moduleKey, actionKey: row.actionKey, value: row.value });
        }
      } else if (operation === 'reset') next = next.filter((row) => row.roleKey !== targetRole);
      else if (rollbackVersion === 0) next = [];
      else {
        const old = await Revision.findById(rollbackVersion).session(session).lean();
        if (!old || old.registryVersion !== REGISTRY_VERSION || old.baselineChecksum !== registry.source.checksum) throw statusError(404, 'Configuration version not found');
        next = validatedOverrides(old.overrides, registry);
      }
      const newConfig = { version: current.version + 1, overrides: validatedOverrides(next, registry) };
      validateRecovery(registry, newConfig);
      const changes = [];
      for (const role of ROLES) for (const module of MODULES) for (const action of ACTIONS) {
        const before = decision(registry, current, role.key, module.key, action.key); const after = decision(registry, newConfig, role.key, module.key, action.key);
        if (before !== after) changes.push({ roleKey: role.key, moduleKey: module.key, actionKey: action.key, previousValue: before, newValue: after });
      }
      if (!changes.length) throw statusError(400, 'No permission changes to save');
      if (actorRole !== 'super_admin' && changes.some((row) => row.roleKey === 'super_admin')) throw statusError(403, 'Only Super Admin may change Super Admin permissions');
      if (actorRole !== 'super_admin' && changes.some((row) => row.roleKey === actorRole && row.newValue && !row.previousValue)) throw statusError(403, 'Cannot grant permissions to your own role');
      // The editor's effective authority must still exist in the exact version
      // being changed, not merely in an earlier request-level check.
      if (!decision(registry, current, actorRole, 'role_permission_settings', 'edit')) throw statusError(403, 'Not authorized');
      const actorVersion = sessionVersionOf(actor);
      const actorDoc = await User.findOneAndUpdate({ _id: actor._id, role: actor.role, isWork: { $ne: false }, userDeleted: { $ne: true }, ...(actorVersion === 0 ? { $or: [{ sessionVersion: 0 }, { sessionVersion: { $exists: false } }] } : { sessionVersion: actorVersion }) }, { $inc: { assignmentGuardVersion: 1 } }, { session, new: true, timestamps: false });
      if (!actorDoc) throw statusError(401, 'Session no longer active');
      const superCount = await User.countDocuments({ role: { $in: ['super_admin', 'Super Admin'] }, isWork: { $ne: false }, userDeleted: { $ne: true }, $expr: { $eq: [{ $type: '$role' }, 'string'] } }).session(session);
      const superRole = registry.roles.find((row) => row.key === 'super_admin');
      const activeSuperRole = await Role.exists({ key: 'super_admin', active: true, registryVersion: REGISTRY_VERSION, sourceChecksum: registry.source.checksum, displayName: superRole.displayName, parentRoleKey: superRole.parentRoleKey }).session(session);
      if (!superCount || !activeSuperRole) throw statusError(409, 'An active Super Admin is required');
      const payload = { version: newConfig.version, registryVersion: REGISTRY_VERSION, baselineChecksum: registry.source.checksum, overrides: newConfig.overrides };
      if (current.version === 0) await Configuration.create([{ _id: 'active', ...payload }], { session });
      else {
        const result = await Configuration.updateOne({ _id: 'active', version: expectedVersion }, { $set: payload }, { session, runValidators: true });
        if (result.matchedCount !== 1) throw statusError(409, 'Configuration changed; reload before saving');
      }
      await Revision.create([{ _id: newConfig.version, previousVersion: current.version, operation, actor: actor._id, registryVersion: REGISTRY_VERSION, baselineChecksum: registry.source.checksum, overrides: newConfig.overrides, changes }], { session });
      const roles = changedRoles(changes); const aliases = LEGACY_ROLE_ALIASES.filter((item) => roles.includes(item.roleKey)).map((item) => item.legacyRole);
      await User.updateMany({ role: { $in: [...roles, ...aliases] }, $expr: { $eq: [{ $type: '$role' }, 'string'] } }, { $inc: { sessionVersion: 1 } }, { session });
      output = { version: newConfig.version, roles, changes: changes.length };
    });
    return output;
  } catch (error) { if (error?.code === 11000) throw statusError(409, 'Configuration changed; reload before saving'); throw error; }
  finally { await session.endSession(); }
};
module.exports = { loadConfiguration, decision, publish, validatedOverrides, validateRecovery };
