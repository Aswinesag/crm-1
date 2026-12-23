const { authorize } = require('./authorize');
const mongoose = require('mongoose');

const response = (res, status, message) => res.status(status).json({ success: false, message });
const ACTIONS = new Set(['view', 'create', 'edit', 'delete', 'approve', 'submit', 'assign', 'export']);

// Use this only where a single endpoint represents distinct business actions
// (for example, submit versus approve). The selector runs before controllers
// and never trusts a client-supplied creator or role identity.
const createWorkflowAuthorize = (authorizationMiddleware = authorize) => (moduleKey, selectAction) => {
  if (typeof selectAction !== 'function') throw new TypeError('An action selector is required');
  const middleware = async (req, res, next) => {
    let actionKey;
    try {
      actionKey = selectAction(req);
    } catch (_) {
      return response(res, 400, 'Invalid workflow action');
    }
    if (!ACTIONS.has(actionKey)) return response(res, 400, 'Invalid workflow action');
    return authorizationMiddleware(moduleKey, actionKey)(req, res, next);
  };
  middleware.rbacWorkflow = { moduleKey };
  return middleware;
};

const createConditionalAuthorize = (authorizationMiddleware = authorize) => (moduleKey, actionKey, shouldAuthorize) => {
  if (typeof shouldAuthorize !== 'function') throw new TypeError('A conditional authorization predicate is required');
  const middleware = (req, res, next) => {
    if (!shouldAuthorize(req)) return next();
    return authorizationMiddleware(moduleKey, actionKey)(req, res, next);
  };
  middleware.rbacConditional = { moduleKey, actionKey };
  return middleware;
};

const createNoSelfApproval = ({ Model, actorField, shouldCheck = () => true }) => {
  if (!Model || typeof actorField !== 'string' || !actorField) throw new TypeError('Model and actorField are required');
  const middleware = async (req, res, next) => {
    if (!shouldCheck(req)) return next();
    try {
      const record = await Model.findById(req.params.id).select(actorField);
      if (!record) return next(); // Preserve the controller's established 404 contract.
      if (!mongoose.isValidObjectId(record[actorField]) || !mongoose.isValidObjectId(req.user?._id)) {
        return response(res, 409, 'Transaction ownership cannot be established');
      }
      if (String(record[actorField]) === String(req.user._id)) {
        return response(res, 403, 'A user cannot approve their own transaction');
      }
      return next();
    } catch (_) {
      return response(res, 503, 'Authorization service unavailable');
    }
  };
  middleware.makerChecker = { actorField };
  return middleware;
};

const statusAction = (mapping) => (req) => mapping[String(req.body?.status || '').trim().toUpperCase()];

module.exports = { createConditionalAuthorize, createNoSelfApproval, createWorkflowAuthorize, statusAction };
