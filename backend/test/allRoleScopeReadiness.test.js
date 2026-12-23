// No database or environment configuration is used in these tests.
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { ROLES, MODULES, ACTIONS, buildRegistryFromWorkbook, getPermissionDecision } = require('../services/rbacRegistryService');
const { createAuthorizeMiddleware } = require('../middleware/authorize');
const { requireCompanySourceScopes } = require('../middleware/requireCompanySourceScopes');
const { scopeForResource, resolveScopePolicy, resourceAccessProfile, isPersonalEndpointAvailable } = require('../services/resourceScopeService');
const { isRuntimeRoleSupported } = require('../services/roleAvailabilityService');
const users = require('../routes/users');

const id = new mongoose.Types.ObjectId('65a000000000000000000001');
const other = new mongoose.Types.ObjectId('65a000000000000000000002');
const actor = (role) => ({ _id: id, role, isWork: true, userDeleted: false });
const response = () => { const state = { status: 200 }; return { state, status(n) { state.status = n; return this; }, json(body) { state.body = body; return this; } }; };

test('all canonical roles have bounded ticket and directory scopes', () => {
  assert.equal(ROLES.length, 14);
  for (const role of ROLES) {
    const ticket = scopeForResource(actor(role.key), 'ticket');
    const directory = scopeForResource(actor(role.key), 'user_directory');
    if (['admin', 'super_admin'].includes(role.key)) {
      assert.deepEqual(ticket, {}); assert.deepEqual(directory, {});
    } else {
      if (role.key === 'ticket_support_product_developer') {
        for (const [i, field] of ['user', 'assignedAgent'].entries()) { assert.equal(String(ticket.$or[i][field]), String(id)); assert.deepEqual(ticket.$or[i].$expr, { $eq: [{ $type: `$${field}` }, 'objectId'] }); }
      } else { assert.equal(String(ticket.user), String(id)); assert.deepEqual(ticket.$expr, { $eq: [{ $type: '$user' }, 'objectId'] }); }
      assert.equal(String(directory._id), String(id));
      assert.deepEqual(directory.$expr, { $eq: [{ $type: '$_id' }, 'objectId'] });
    }
    assert.equal(isRuntimeRoleSupported(role.key), true);
    if (!['admin', 'super_admin', 'coordinator', 'engineer', 'manager'].includes(role.key)) {
      const lead = scopeForResource(actor(role.key), 'lead');
      assert.equal(String(lead.$or[0].coordinator_id), String(id));
      assert.equal(String(lead.$or[1].engineer_id), String(id));
      assert.deepEqual(lead.$or[0].$expr, { $eq: [{ $type: '$coordinator_id' }, 'objectId'] });
      assert.deepEqual(lead.$or[1].$expr, { $eq: [{ $type: '$engineer_id' }, 'objectId'] });
    }
  }
  for (const role of ['manager', 'sales_manager', 'sales_executive', 'purchase_manager', 'accounts_finance', 'inventory_store_manager']) {
    assert.equal(resolveScopePolicy(actor(role), 'invoice').allowed, false);
    assert.equal(resolveScopePolicy(actor(role), 'warehouse').allowed, false);
  }
  assert.equal(resolveScopePolicy(actor('manager'), 'lead').policy, 'company_wide');
  assert.deepEqual(scopeForResource({ ...actor('sales_manager'), isWork: false }, 'ticket'), { _id: { $in: [] } });
  assert.deepEqual(scopeForResource({ ...actor('sales_manager'), _id: other, userDeleted: true }, 'user_directory'), { _id: { $in: [] } });
  assert.deepEqual(scopeForResource(actor('not_a_role'), 'ticket'), { _id: { $in: [] } });
});

test('administrative user mutations require company directory scope, not merely a role name or grant', () => {
  for (const [method, path] of [['post', '/'], ['put', '/:id'], ['delete', '/:id']]) {
    const layer = users.stack.find((entry) => entry.route?.path === path && entry.route.methods[method]);
    assert.ok(layer, `${method} ${path}`);
    assert.ok(layer.route.stack.some((entry) => entry.handle.sourceScopes?.includes('user_directory')));
  }
  const guard = requireCompanySourceScopes('user_directory');
  for (const role of ['manager', 'sales_manager', 'coordinator', 'engineer']) {
    const res = response(); let called = false;
    guard({ user: actor(role) }, res, () => { called = true; });
    assert.equal(res.state.status, 403); assert.equal(called, false);
  }
  for (const role of ['admin', 'super_admin', 'Admin', 'Super Admin']) {
    const res = response(); let called = false;
    guard({ user: actor(role) }, res, () => { called = true; });
    assert.equal(called, true); assert.equal(res.state.status, 200);
  }
});

test('new roles use an exact default-deny resource fence independently of workbook grants', () => {
  for (const role of ROLES) {
    const profile = resourceAccessProfile(actor(role.key));
    assert.equal(profile, ['admin', 'super_admin', 'coordinator', 'engineer'].includes(role.key) ? 'established' : 'personal');
  }
  assert.equal(resourceAccessProfile(actor('unknown')), null);
  for (const [base, path, method] of [
    ['/api/auth', '/permissions', 'GET'], ['/api/users', '/', 'GET'], ['/api/leads', '/', 'GET'],
    ['/api/tickets', '/count', 'GET'], ['/api/reports', '/download/pdf', 'POST'], ['/api/inventory', '/', 'GET'], ['/api/inventory', '/transfer', 'POST'], ['/api/inventory', '/stock-in', 'POST'], ['/api/inventory', '/transactions', 'GET'], ['/api/inventory', '/reorder-alerts', 'GET'],
  ]) assert.equal(isPersonalEndpointAvailable(base, path, method), true, `${method} ${base}${path}`);
  for (const [base, path, method] of [
    ['/api/invoices', '/', 'GET'], ['/api/payments', '/razorpay/order', 'POST'], ['/api/inventory', '/unapproved', 'POST'],
    ['/api/users', '/', 'POST'], ['/api/users', '/507f1f77bcf86cd799439011', 'PUT'],
    ['/api/leads', '/upload-Leads', 'POST'], ['/api/leads', '/send-quotation/507f1f77bcf86cd799439011', 'POST'],
    ['/api/leads', '/507f1f77bcf86cd799439011/notes/extra', 'POST'], ['/api/tickets', '/507f1f77bcf86cd799439011', 'DELETE'],
    ['/api/logs', '/', 'GET'], ['/api/remainders', '/', 'GET'], ['', '/api/leads', 'GET'],
  ]) assert.equal(isPersonalEndpointAvailable(base, path, method), false, `${method} ${base}${path}`);
});

test('mocked authorization middleware obeys all 3,360 exact workbook decisions', async () => {
  const registry = buildRegistryFromWorkbook(); let checks = 0;
  const authorize = createAuthorizeMiddleware(async ({ user, moduleKey, actionKey }) => ({
    allowed: getPermissionDecision(registry, user.role, moduleKey, actionKey), roleKey: user.role, registryVersion: registry.version,
  }));
  for (const role of ROLES) for (const module of MODULES) for (const action of ACTIONS) {
    const expected = getPermissionDecision(registry, role.key, module.key, action.key);
    const res = response(); let called = false;
    await authorize(module.key, action.key)({ user: actor(role.key) }, res, () => { called = true; });
    assert.equal(called, expected, `${role.key}/${module.key}/${action.key}`);
    assert.equal(res.state.status, expected ? 200 : 403); checks++;
  }
  assert.equal(checks, 3360);
});
require('./helpers/mockEmptyPermissionConfiguration');
