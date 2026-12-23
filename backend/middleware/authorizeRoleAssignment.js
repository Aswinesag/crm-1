const { resolvePermission, loadAuthorizationContext } = require('../services/authorizationService');
const { resolveRoleKey } = require('../services/rbacRegistryService');
const {
  UserAdministrationError,
  requestedRoleKey,
} = require('../services/userAdministrationService');

const response = (res, status, message) => res.status(status).json({ success: false, message });

// Role assignment is deliberately a second permission check in addition to
// user_management/create or user_management/edit.  The approved matrix has an
// explicit role_permission_settings/assign action for this sensitive change.
const createRoleAssignmentMiddleware = (permissionResolver = resolvePermission, roleContextResolver = loadAuthorizationContext) => (options = {}) => async (req, res, next) => {
  const hasRole = Object.prototype.hasOwnProperty.call(req.body || {}, 'role');
  if (!hasRole) {
    if (options.required) return response(res, 400, 'Role is required');
    return next();
  }

  let targetRoleKey;
  try {
    targetRoleKey = requestedRoleKey(req.body.role);
  } catch (error) {
    if (error instanceof UserAdministrationError) return response(res, error.status, error.message);
    return response(res, 400, 'Invalid role');
  }

  let result;
  try {
    result = await permissionResolver({
      user: req.user,
      moduleKey: 'role_permission_settings',
      actionKey: 'assign',
    });
  } catch (_) {
    return response(res, 503, 'Authorization service unavailable');
  }

  if (result?.allowed !== true) {
    if (result?.status === 401) return response(res, 401, 'Authentication required');
    if (result?.status === 503) return response(res, 503, 'Authorization service unavailable');
    return response(res, 403, 'Not authorized');
  }

  if (!result.roleKey || result.roleKey !== resolveRoleKey(req.user?.role)) {
    return response(res, 403, 'Not authorized');
  }

  // Assignment validity depends on the persisted canonical Role, not merely
  // a recognized label. A missing/inactive/unverifiable role fails closed.
  let target;
  try { target = await roleContextResolver({ user: { _id: req.user._id, role: targetRoleKey, isWork: true, userDeleted: false } }); }
  catch (_) { return response(res, 503, 'Authorization service unavailable'); }
  if (!target?.allowed) return response(res, target?.status === 503 ? 503 : 400, target?.status === 503 ? 'Authorization service unavailable' : 'Role is not active or assignable');

  req.roleAssignmentAuthorization = {
    actorRoleKey: result.roleKey,
    targetRoleKey,
    registryVersion: result.registryVersion,
  };
  return next();
};

const authorizeRoleAssignment = createRoleAssignmentMiddleware();

module.exports = { authorizeRoleAssignment, createRoleAssignmentMiddleware };
