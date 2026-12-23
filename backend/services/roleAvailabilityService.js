const { resolveRoleKey, ROLES, LEGACY_ROLE_ALIASES } = require('./rbacRegistryService');

// Role validity is separate from resource authorization. New canonical roles
// authenticate, while unimplemented resource paths remain denied by the scope
// fence in protect and by their existing resource guards.
const ASSIGNABLE_ROLES = Object.freeze(ROLES.map((role) => role.key));
const acceptedLabels = new Set([...ASSIGNABLE_ROLES, ...LEGACY_ROLE_ALIASES.map((alias) => alias.legacyRole)]);
const isRuntimeRoleSupported = (role) => acceptedLabels.has(role) && Boolean(resolveRoleKey(role));
const isAssignableRole = (role) => acceptedLabels.has(role) && Boolean(resolveRoleKey(role));

module.exports = { ASSIGNABLE_ROLES, isRuntimeRoleSupported, isAssignableRole };
