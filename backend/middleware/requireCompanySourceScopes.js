const { resolveScopePolicy } = require('../services/resourceScopeService');

// For endpoints whose existing aggregation reads whole collections, proceed
// only when every source has an explicit company-wide resource policy. A
// future narrower policy must be implemented in the query, not bypassed here.
const requireCompanySourceScopes = (...sources) => {
  const guard = (req, res, next) => {
    if (!sources.length || sources.some((source) => {
      const decision = resolveScopePolicy(req.user, source);
      return !decision.allowed || decision.policy !== 'company_wide';
    })) return res.status(403).json({ success: false, message: 'Resource scope unavailable' });
    return next();
  };
  // Descriptive metadata for route-wiring tests; it does not authorize.
  guard.sourceScopes = Object.freeze([...sources]);
  return guard;
};

module.exports = { requireCompanySourceScopes };
