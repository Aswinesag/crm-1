const { resolvePermission } = require('../services/authorizationService');

const response = (res, status, message) => res.status(status).json({ success: false, message });

// Dependency injection keeps the middleware unit-testable while route modules
// opt into the canonical permission registry.
const createAuthorizeMiddleware = (permissionResolver = resolvePermission) => (moduleKey, actionKey) => {
  const middleware = async (req, res, next) => {
    if (!req.user?._id) return response(res, 401, 'Authentication required');

    let result;
    try {
      result = await permissionResolver({ user: req.user, moduleKey, actionKey });
    } catch (_) {
      return response(res, 503, 'Authorization service unavailable');
    }

    if (result?.allowed === true) {
      req.authorization = {
        roleKey: result.roleKey,
        registryVersion: result.registryVersion,
        organizationalScope: result.organizationalScope,
      };
      return next();
    }

    if (result?.status === 401) return response(res, 401, 'Authentication required');
    if (result?.status === 503) return response(res, 503, 'Authorization service unavailable');
    return response(res, 403, 'Not authorized');
  };
  // Route-level metadata is non-authoritative and supports wiring regression
  // tests; access decisions remain entirely in the persisted registry.
  middleware.rbac = { moduleKey, actionKey };
  return middleware;
};

const authorize = createAuthorizeMiddleware();

module.exports = { authorize, createAuthorizeMiddleware };
