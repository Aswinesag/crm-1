const User = require('../models/User');
const { resolveRoleKey } = require('../services/rbacRegistryService');
const { isRuntimeRoleSupported } = require('../services/roleAvailabilityService');
const { loadAuthorizationContext } = require('../services/authorizationService');
const { resourceAccessProfile, isPersonalEndpointAvailable } = require('../services/resourceScopeService');
const {
  AuthConfigurationError,
  isActiveAccount,
  sessionVersionOf,
  verifySessionToken,
} = require('../utils/authSession');

const unauthorized = (res) => res.status(401).json({ message: 'Not authorized' });

const protect = async (req, res, next) => {
  const authorization = req.headers?.authorization;
  if (!authorization || !authorization.startsWith('Bearer ')) return unauthorized(res);

  const token = authorization.slice('Bearer '.length).trim();
  if (!token) return unauthorized(res);

  let claims;
  try {
    claims = verifySessionToken(token);
  } catch (error) {
    if (error instanceof AuthConfigurationError) {
      return res.status(503).json({ message: 'Authentication service unavailable' });
    }
    return unauthorized(res);
  }

  try {
    const { userId, sessionVersion } = claims;
    const user = await User.findById(userId).select('-password');

    if (!isActiveAccount(user) || sessionVersionOf(user) !== sessionVersion) {
      return unauthorized(res);
    }
    if (!isRuntimeRoleSupported(user.role)) return res.status(403).json({ message: 'Not authorized' });
    // Some authenticated endpoints have no workbook action gate. An inactive
    // role or unavailable registry must not bypass those endpoints.
    const context = await loadAuthorizationContext({ user });
    if (!context.allowed) return res.status(context.status === 503 ? 503 : 403).json({ message: context.status === 503 ? 'Authorization service unavailable' : 'Not authorized' });
    if (resourceAccessProfile(user) === 'personal' && !isPersonalEndpointAvailable(req.baseUrl, req.path, req.method)) {
      return res.status(403).json({ message: 'Resource scope unavailable' });
    }

    req.user = user;
    req.auth = { sessionVersion };
    return next();
  } catch (_) {
    return res.status(503).json({ message: 'Authentication service unavailable' });
  }
};

const restrictTo = (...roles) => {
  return (req, res, next) => {
    const roleKey = resolveRoleKey(req.user?.role);
    if (!roleKey || !roles.some((role) => resolveRoleKey(role) === roleKey)) {
      return res.status(403).json({ message: 'Not authorized for this role' });
    }
    next();
  };
};

module.exports = { protect, restrictTo };
