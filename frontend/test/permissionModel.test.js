import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { hasPermission, parseMatrix, parseSnapshot } from '../src/permissions/permissionModel.js';
import { inventoryScopeVisible, routeVisible } from '../src/permissions/routePermissions.js';
import { mayReview } from '../src/permissions/makerChecker.js';
import { roleIdentity, roleLabel } from '../src/permissions/supportedRoles.js';
import { createMatrixLoader } from '../src/permissions/matrixLoader.js';
import { preloadAuthorizedData } from '../src/permissions/preload.js';

const require = createRequire(import.meta.url);
const { buildRegistryFromWorkbook, getPermissionDecision } = require('../../backend/services/rbacRegistryService');
const registry = { ...buildRegistryFromWorkbook(), configurationVersion: 0, overrides: [] };
const response = (roleKey) => ({ success: true, data: { version: registry.version, configurationVersion: 0, role: { key: roleKey }, accessProfile: 'established', roles: registry.roles, modules: registry.modules, actions: registry.actions, permissions: registry.permissions.filter((entry) => entry.roleKey === roleKey).map(({ moduleKey, decisions }) => ({ moduleKey, decisions })) } });

test('snapshot grants and denies exactly the server-derived decisions and defaults to deny', () => {
  const snapshot = parseSnapshot(response('engineer'));
  assert.equal(hasPermission(snapshot, 'products', 'view'), true);
  assert.equal(hasPermission(snapshot, 'products', 'create'), false);
  assert.equal(hasPermission(snapshot, 'unknown', 'view'), false);
  assert.equal(hasPermission(snapshot, 'products', 'unknown'), false);
  assert.equal(hasPermission(null, 'products', 'view'), false);
  for (const entry of registry.permissions.filter((entry) => entry.roleKey === 'engineer')) for (const action of registry.actions) assert.equal(hasPermission(snapshot, entry.moduleKey, action.key), getPermissionDecision(registry, 'engineer', entry.moduleKey, action.key));
});

test('Inventory visibility uses backend scope and fails closed when scope metadata is missing', () => {
  const paths = ['/inventory/overview', '/inventory/stock-in', '/inventory/stock-out', '/inventory/transfer', '/inventory/audit', '/inventory/transactions', '/inventory/reorder-alerts'];
  for (const path of paths) {
    assert.equal(inventoryScopeVisible(path, 'company_wide'), true, path);
    assert.equal(inventoryScopeVisible(path, 'warehouse_membership'), true, path);
    assert.equal(inventoryScopeVisible(path, 'unavailable'), false, path);
    assert.equal(inventoryScopeVisible(path), false, path);
  }
  assert.equal(inventoryScopeVisible('/leads', 'unavailable'), true);
  assert.equal(parseSnapshot(response('admin')).inventoryScope, 'unavailable');
  const malformed = response('admin'); malformed.data.inventoryScope = 'forged'; assert.throws(() => parseSnapshot(malformed), /inventory scope/);
  const invalidPair = response('admin'); invalidPair.data.inventoryScope = 'warehouse_membership'; assert.throws(() => parseSnapshot(invalidPair), /inventory scope/);
});

test('product master routes require product and category view for company actors', () => {
  for (const path of ['/product-master/products', '/product-master/raw-materials', '/product-master/components']) {
    assert.equal(routeVisible(path, () => true, 'established'), true);
    assert.equal(routeVisible(path, (module, action) => !(module === 'product_categories' && action === 'view'), 'established'), false);
    assert.equal(routeVisible(path, (module, action) => !(module === 'products' && action === 'view'), 'established'), false);
  }
});

test('company Inventory routes retain required source permissions', () => {
  for (const route of ['/inventory/overview', '/inventory/stock-in', '/inventory/stock-out', '/inventory/transfer', '/inventory/audit', '/inventory/transactions', '/inventory/reorder-alerts']) {
    for (const source of ['products', 'product_categories', 'warehouse_store']) {
      assert.equal(routeVisible(route, (module) => module !== source, 'established'), false, `${route} ${source}`);
    }
  }
  assert.equal(routeVisible('/inventory/transactions', (module) => module !== 'user_management', 'established'), false);
  assert.equal(routeVisible('/inventory/transactions', (module) => module !== 'user_management', 'personal'), true);
});

test('missing, failed, incomplete and malformed snapshots fail closed', () => {
  for (const value of [null, {}, { success: false }, { success: true, data: {} }, response('unknown')]) assert.throws(() => parseSnapshot(value));
  const incomplete = response('engineer'); incomplete.data.permissions[0] = { ...incomplete.data.permissions[0], decisions: { view: true } };
  assert.throws(() => parseSnapshot(incomplete));
  const unknownRole = response('engineer'); unknownRole.data.role = { key: 'forged' };
  assert.throws(() => parseSnapshot(unknownRole));
  assert.throws(() => parseMatrix({ success: false }));
});

test('matrix validates 14 roles, 30 modules and all 3360 backend-derived cells', () => {
  const matrix = parseMatrix({ success: true, data: registry });
  // The HTTP controller intentionally omits hierarchy metadata.
  const httpShape = { ...registry, roles: registry.roles.map(({ key, displayName }) => ({ key, displayName })) };
  assert.equal(parseMatrix({ success: true, data: httpShape }).roles.length, 14);
  assert.equal(matrix.roles.length, 14); assert.equal(matrix.modules.length, 30); assert.equal(matrix.actions.length, 8);
  let count = 0;
  for (const role of matrix.roles) for (const module of matrix.modules) for (const action of matrix.actions) {
    assert.equal(matrix.decisions.get(`${role.key}:${module.key}`)[action.key], getPermissionDecision(registry, role.key, module.key, action.key)); count++;
  }
  assert.equal(count, 3360);
});

test('route visibility requires view and additional create/edit grants where applicable', () => {
  const engineer = parseSnapshot(response('engineer'));
  const can = (module, action) => hasPermission(engineer, module, action);
  assert.equal(routeVisible('/invoice-management', can), can('invoices', 'view'));
  assert.equal(routeVisible('/createUser', can), false);
  assert.equal(routeVisible('/procurement/purchase-bills/new', can), false);
  assert.equal(routeVisible('/unknown-route', can), false);
  assert.equal(routeVisible('/profile', can), true);
});

test('route variants cannot bypass action gates and unknown nested paths fail closed', () => {
  const viewOnly = (_module, action) => action === 'view';
  for (const path of ['/createUser/', '/CREATEUSER', '/Leads/Create/', '/inventory/stock-in/', '/INVENTORY/TRANSFER/', '/ticket/', '/procurement/grns/create/']) assert.equal(routeVisible(path, viewOnly), false, path);
  for (const path of ['/PROFILE/', '/Calendar/']) assert.equal(routeVisible(path, viewOnly), true, path);
  assert.equal(routeVisible('/editLead/123/extra', () => true), false);
  assert.equal(routeVisible('/unknown/', () => true), false);
  assert.equal(routeVisible('/CREATEUSER/', () => true), true);
});

test('matrix rejects malformed metadata, array shapes, duplicate pairs and nonboolean decisions', () => {
  const invalid = [
    (d) => { d.modules[0].displayName = null; },
    (d) => { d.roles[0].key = ''; },
    (d) => { d.actions[0].displayName = 7; },
    (d) => { d.roles[0].parentRoleKey = 12; },
    (d) => { d.modules = { length: 30 }; },
    (d) => { d.permissions[1] = structuredClone(d.permissions[0]); },
    (d) => { d.permissions[0].decisions.view = 'true'; },
    (d) => { delete d.permissions[0].decisions.view; },
    (d) => { d.configurationVersion = -1; },
    (d) => { d.overrides = [{ roleKey: d.roles[0].key, moduleKey: d.modules[0].key, actionKey: 'view', value: false }]; },
  ];
  for (const mutate of invalid) {
    const data = structuredClone(registry); mutate(data);
    assert.throws(() => parseMatrix({ success: true, data }));
  }
});

test('matrix loader recovers after failure and ignores older requests and disposal', async () => {
  const events = [];
  const pending = [];
  const loader = createMatrixLoader(() => new Promise((resolve, reject) => pending.push({ resolve, reject })), (state) => events.push(state.status));
  const first = loader.load();
  pending[0].reject({ response: { status: 503 } }); await first;
  assert.deepEqual(events, ['loading', 'unavailable']);
  const stale = loader.load(); const latest = loader.load();
  pending[2].resolve({ data: { success: true, data: registry } }); await latest;
  pending[1].reject({ response: { status: 403 } }); await stale;
  assert.deepEqual(events, ['loading', 'unavailable', 'loading', 'loading', 'ready']);
  const disposed = loader.load(); loader.dispose(); pending[3].resolve({ data: { success: true, data: registry } }); await disposed;
  assert.equal(events.at(-1), 'loading');
  const denied = createMatrixLoader(async () => { throw { response: { status: 403 } }; }, (state) => events.push(state.status));
  await denied.load(); assert.equal(events.at(-1), 'denied');
});

test('independent preloads isolate errors and respect permissions and unmount', async () => {
  const calls = [], results = [], errors = [];
  let active = true;
  const requests = Object.fromEntries(['leads', 'engineers', 'reminders', 'users'].map((key) => [key, async () => { calls.push(key); if (key === 'leads') throw new Error('failed'); return key; }]));
  const onData = Object.fromEntries(Object.keys(requests).map((key) => [key, (value) => results.push(value)]));
  await preloadAuthorizedData({ can: () => true, isActive: () => active, requests, onData, onError: (key) => errors.push(key) });
  assert.deepEqual(calls.sort(), ['engineers', 'leads', 'reminders', 'users']);
  assert.deepEqual(results.sort(), ['engineers', 'reminders', 'users']); assert.deepEqual(errors, ['leads']);
  calls.length = 0; results.length = 0; active = false;
  await preloadAuthorizedData({ can: () => false, isActive: () => active, requests, onData, onError: (key) => errors.push(key) });
  assert.deepEqual(calls, ['reminders']); assert.deepEqual(results, []);
});

test('maker-checker fails closed for self approval and missing ownership', () => {
  const actor = '507f1f77bcf86cd799439011', creator = '507f1f77bcf86cd799439012', submitter = '507f1f77bcf86cd799439013';
  assert.equal(mayReview(actor, creator, submitter), true);
  assert.equal(mayReview(actor, actor, submitter), false);
  assert.equal(mayReview(actor, creator, { _id: actor }), false);
  assert.equal(mayReview(actor, creator, null), false);
  assert.equal(mayReview(actor, creator, null, { requireSubmitter: false }), true);
  assert.equal(mayReview(actor, 'bad', submitter), false);
});

test('role presentation is independent of server-provided assignment availability', () => {
  assert.equal(roleIdentity('Super Admin'), 'super_admin');
  assert.equal(roleIdentity('engineer'), 'engineer');
  assert.equal(roleLabel('sales_manager', registry.roles), 'Sales Manager');
  const admin = response('admin');
  admin.data.assignableRoles = ['Engineer', 'engineer'];
  assert.deepEqual(parseSnapshot(admin).assignableRoles, ['Engineer', 'engineer']);
  const engineer = response('engineer'); engineer.data.assignableRoles = ['super_admin'];
  assert.deepEqual(parseSnapshot(engineer).assignableRoles, []);
  assert.deepEqual(parseSnapshot(response('admin')).assignableRoles, []);
});
