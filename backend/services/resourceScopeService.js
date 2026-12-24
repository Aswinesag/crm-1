const mongoose = require('mongoose');
const { resolveRoleKey, ROLES } = require('./rbacRegistryService');

// Scope is not an action grant. Callers must authenticate and check the exact
// workbook permission before using these helpers. Actors come from req.user,
// never from request parameters. Filters and pipeline stages are server-built.
const ROLE_POLICIES = Object.freeze({
  super_admin: 'company_wide', admin: 'company_wide',
  coordinator: 'coordinator', engineer: 'engineer', manager: 'company_wide',
  sales_manager: 'sales_lead', sales_executive: 'sales_lead',
  ticket_support_product_developer: 'own_ticket',
});
const EMPTY = () => ({ _id: { $in: [] } });
const actorId = (actor) => mongoose.isObjectIdOrHexString(actor?._id)
  ? new mongoose.Types.ObjectId(String(actor._id)) : null;
const scalarObjectId = (field) => ({ $eq: [{ $type: `$${field}` }, 'objectId'] });
const ADMIN_SHARED_SOURCES = new Set(['product_master', 'product_categories', 'inventory', 'warehouse', 'vendor', 'purchase_order', 'purchase_request', 'rfq', 'grn', 'supplier_bill', 'accounts_payable', 'supplier_payment', 'invoice', 'customer_payment', 'subscription', 'subscription_plan', 'subscription_reminder']);
const CANONICAL_ROLES = new Set(ROLES.map((role) => role.key));
const ESTABLISHED_ROLES = new Set(['admin', 'super_admin', 'coordinator', 'engineer']);

// Default-deny fence for newly enabled roles. It is an additional resource
// boundary, never a substitute for the route's workbook action check. Each
// permitted handler below already applies a server-derived personal scope.
// Match exact mount and canonical paths; malformed/unknown paths fail closed.
const resourceAccessProfile = (actor) => {
  const roleKey = resolveRoleKey(actor?.role);
  if (!CANONICAL_ROLES.has(roleKey)) return null;
  return ESTABLISHED_ROLES.has(roleKey) ? 'established' : 'personal';
};
const isPersonalEndpointAvailable = (baseUrl, path, method) => {
  const base = typeof baseUrl === 'string' ? baseUrl.toLowerCase().replace(/\/+$/, '') : '';
  const target = typeof path === 'string' ? path.toLowerCase().replace(/\/+$/, '') || '/' : '';
  const verb = String(method || '').toUpperCase();
  const id = '[0-9a-f]{24}';
  if (base === '/api/auth') return (verb === 'GET' && ['/me', '/permissions', '/permissions/matrix', '/logout'].includes(target)) || (verb === 'POST' && target === '/logout');
  if (base === '/api/users') return (verb === 'GET' && ['/', '/self-or-subordinates'].includes(target)) || (verb === 'PUT' && target === '/me') || (verb === 'DELETE' && target === '/me/avatar');
  if (base === '/api/warehouses') return verb === 'GET' && (target === '/' || new RegExp(`^/${id}$`).test(target));
  if (base === '/api/inventory') return (verb === 'GET' && (['/', '/transactions', '/reorder-alerts', '/audits', '/assignment-options'].includes(target) || new RegExp(`^/transactions/${id}$`).test(target) || new RegExp(`^/(?:warehouse|product|rawmaterial|component)/${id}$`).test(target))) || (verb === 'POST' && ['/transfer', '/stock-in', '/stock-out', '/audit'].includes(target));
  if (base === '/api/erp-dashboard') return verb === 'GET' && target === '/warehouse-summary';
  if (base === '/api/dashboard') return verb === 'GET' && ['/summary', '/recent-transactions', '/stock-overview', '/monthly-report', '/top-materials', '/low-stock-list'].includes(target);
  if (base === '/api/purchase-requisitions') return verb === 'GET' && (target === '/' || new RegExp(`^/${id}$`).test(target));
  if (base === '/api' && verb === 'GET') return ['/products', '/raw-materials', '/components'].includes(target);
  if (base === '/api/product-settings' && verb === 'GET') return ['/categories', '/subcategories', '/brands', '/units', '/hsn-codes'].includes(target);
  if (base === '/api/tickets') return (verb === 'GET' && (['/', '/count', '/agents'].includes(target) || new RegExp(`^/${id}(?:/attachments(?:/${id})?)?$`).test(target))) || (verb === 'POST' && (target === '/' || new RegExp(`^/${id}/(?:comments|attachments)$`).test(target))) || (verb === 'DELETE' && new RegExp(`^/${id}/attachments/${id}$`).test(target)) || (verb === 'PUT' && (new RegExp(`^/${id}$`).test(target) || new RegExp(`^/${id}/assignment$`).test(target)));
  if (base === '/api/leads') {
    if (verb === 'GET') return target === '/' || target === '/deleted-leads' || /^\/company\/[^/%]+$/.test(target);
    if (verb === 'POST') return target === '/' || new RegExp(`^/${id}/notes$`).test(target);
    if (verb === 'PUT') return new RegExp(`^/${id}$`).test(target) || new RegExp(`^/update-assigned-to/${id}$`).test(target);
    if (verb === 'DELETE') return new RegExp(`^/${id}$`).test(target);
  }
  if (base === '/api/reports' && verb === 'POST') return ['/preview', '/download/pdf', '/download/excel'].includes(target);
  return false;
};

const resolveScopePolicy = (actor, resource) => {
  const id = actorId(actor);
  const roleKey = resolveRoleKey(actor?.role);
  const policy = Object.hasOwn(ROLE_POLICIES, roleKey) ? ROLE_POLICIES[roleKey] : null;
  if (!id || !CANONICAL_ROLES.has(roleKey) || actor.userDeleted === true || actor.isWork === false) {
    return { allowed: false, reason: 'unsupported_scope' };
  }
  // Personal resources have a persisted, scalar user ObjectId. This bounded
  // rule supplies no action grants and does not enable any role at runtime.
  if (!['admin', 'super_admin', 'coordinator', 'engineer'].includes(roleKey)
      && ['ticket', 'user_directory'].includes(resource)) {
    return { allowed: true, policy: resource === 'ticket' ? (roleKey === 'ticket_support_product_developer' ? 'own_or_assigned_ticket' : 'own_ticket') : 'own_directory', actorId: id };
  }
  if (resource === 'lead' && !['admin', 'super_admin', 'coordinator', 'engineer', 'manager', 'sales_manager', 'sales_executive'].includes(roleKey)) {
    return { allowed: true, policy: 'own_or_assigned_lead', actorId: id };
  }
  if (!policy) return { allowed: false, reason: 'unsupported_scope' };
  // Existing Admin/Super Admin policies are company-wide. No equivalent
  // shared-resource policy is assumed for any other role.
  if (ADMIN_SHARED_SOURCES.has(resource)) {
    return ['admin', 'super_admin'].includes(roleKey)
      ? { allowed: true, policy: 'company_wide', actorId: id }
      : { allowed: false, reason: 'unresolved_resource_scope' };
  }
  // Manager's organization-wide metadata does not settle separate disclosure
  // policies (tickets, reminders and activity logs) or enable its assignment.
  if (!['lead', 'ticket', 'reminder', 'activity_log', 'user_directory'].includes(resource)
    || (roleKey === 'manager' && resource !== 'lead')
    || (policy === 'sales_lead' && resource !== 'lead')
    || (policy === 'own_ticket' && resource !== 'ticket')) {
    return { allowed: false, reason: 'unresolved_resource_scope' };
  }
  return { allowed: true, policy, actorId: id };
};

const scopeForResource = (actor, resource, { includeDeleted = false } = {}) => {
  const resolved = resolveScopePolicy(actor, resource);
  if (!resolved.allowed) return EMPTY();
  if (resource === 'lead') {
    const query = includeDeleted ? {} : { status: { $ne: 'deleted' } };
    if (resolved.policy === 'coordinator') {
      query.coordinator_id = resolved.actorId;
      query.$expr = scalarObjectId('coordinator_id');
    }
    if (resolved.policy === 'engineer') {
      query.engineer_id = resolved.actorId;
      query.$expr = scalarObjectId('engineer_id');
    }
    if (resolved.policy === 'sales_lead' || resolved.policy === 'own_or_assigned_lead') {
      // coordinator_id is set from the authenticated creator; engineer_id is
      // the existing validated assignment relationship. A malformed array
      // must not match MongoDB's normal scalar-to-array equality semantics.
      query.$or = ['coordinator_id', 'engineer_id'].map((field) => ({
        [field]: resolved.actorId,
        $expr: scalarObjectId(field),
      }));
    }
    return query;
  }
  if (resolved.policy === 'company_wide') return {};
  if (resource === 'ticket' && resolved.policy === 'own_or_assigned_ticket') {
    return { $or: ['user', 'assignedAgent'].map((field) => ({ [field]: resolved.actorId, $expr: scalarObjectId(field) })) };
  }
  const field = resource === 'ticket' ? 'user' : resource === 'user_directory' ? '_id' : 'userId';
  return { [field]: resolved.actorId, $expr: scalarObjectId(field) };
};

const intersect = (scope, filter = {}) => ({ $and: [scope, filter] });
const scopedQuery = (actor, resource, filter = {}, options = {}) =>
  intersect(scopeForResource(actor, resource, options), filter);
const scopedIdQuery = (actor, resource, id, options = {}) => ({
  $and: [
    { _id: mongoose.isObjectIdOrHexString(id) ? new mongoose.Types.ObjectId(String(id)) : { $in: [] } },
    scopeForResource(actor, resource, options),
  ],
});

// The scoped lookup uses the exact same database predicate as lists; absent,
// malformed and inaccessible references are indistinguishable to the caller.
const findRelated = (model, actor, resource, id, options = {}) =>
  model.findOne(scopedIdQuery(actor, resource, id, options));
const scopeAggregation = (actor, resource, pipeline = [], options = {}) => [
  { $match: scopeForResource(actor, resource, options) }, ...pipeline,
];

module.exports = { resolveScopePolicy, scopeForResource, intersect, scopedQuery, scopedIdQuery, findRelated, scopeAggregation, resourceAccessProfile, isPersonalEndpointAvailable };
