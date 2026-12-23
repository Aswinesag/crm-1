import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { parseSnapshot, hasPermission } from '../src/permissions/permissionModel.js';
import { routeModule, routeVisible } from '../src/permissions/routePermissions.js';

const require = createRequire(import.meta.url);
const { buildRegistryFromWorkbook, getPermissionDecision } = require('../../backend/services/rbacRegistryService');
const registry = buildRegistryFromWorkbook();
const paths = {
  dashboard: '/', leads: '/leads', quotations: '/quotation', customers: '/account',
  purchase_requests: '/purchase-request', purchase_orders: '/procurement/purchase-orders',
  goods_receipt_grn: '/procurement/grns', supplier_bills: '/procurement/purchase-bills',
  supplier_payments: '/supplier-payments', invoices: '/invoice-management', customer_payments: '/customer-payments',
  dispatch: '/dispatch-orders', bom_engineering: '/bom', production_planning: '/production-planning',
  work_orders: '/work-orders', production: '/production-orders', products: '/product-master/products',
  product_categories: '/product-settings/categories', warehouse_store: '/product-settings/warehouses',
  inventory_stock: '/inventory/overview', stock_transfer: '/inventory/transfer', stock_adjustment: '/inventory/audit',
  ticket_support: '/tickets', reports: '/report', audit_log: '/activityLogs', user_management: '/users',
  role_permission_settings: '/permission-management',
};

test('all 14 workbook snapshots preserve every decision and mapped route requires its exact grants', () => {
  let decisions = 0; let routeChecks = 0;
  for (const role of registry.roles) {
    const snapshot = parseSnapshot({ success: true, data: {
      version: registry.version, configurationVersion: 0, role: { key: role.key }, accessProfile: 'established', roles: registry.roles, modules: registry.modules, actions: registry.actions,
      permissions: registry.permissions.filter((entry) => entry.roleKey === role.key).map(({ moduleKey, decisions: values }) => ({ moduleKey, decisions: values })),
    } });
    const can = (module, action) => hasPermission(snapshot, module, action);
    for (const module of registry.modules) for (const action of registry.actions) {
      assert.equal(can(module.key, action.key), getPermissionDecision(registry, role.key, module.key, action.key)); decisions++;
    }
    for (const [module, route] of Object.entries(paths)) {
      assert.equal(routeModule(route), module, `${role.key} ${route}`);
      const extra = module === 'quotations' || module === 'reports' ? can('leads', 'view')
        : ['stock_transfer', 'stock_adjustment'].includes(module) ? can(module, 'create') : true;
      assert.equal(routeVisible(route, can), can(module, 'view') && extra, `${role.key} ${route}`); routeChecks++;
    }
    assert.equal(routeVisible('/not-a-crm-route', can), false);
    assert.equal(routeVisible('/createUser', can), can('user_management', 'view') && can('user_management', 'create') && can('role_permission_settings', 'assign'));
  }
  assert.equal(decisions, 3360); assert.equal(routeChecks, 14 * Object.keys(paths).length);
});

test('personal profile hides unavailable finance, procurement and shared browser-local workflows', () => {
  const can = () => true;
  for (const route of ['/invoice-management', '/supplier-payments', '/procurement/grns', '/dispatch-orders', '/shipment-tracking', '/bom', '/production-planning', '/calendar', '/erp-dashboard', '/createUser']) {
    assert.equal(routeVisible(route, can, 'personal'), false, route);
  }
  for (const route of ['/leads', '/account', '/tickets', '/report', '/users', '/profile', '/permission-management', '/product-settings/warehouses', '/inventory/overview']) assert.equal(routeVisible(route, can, 'personal'), true, route);
  assert.equal(routeVisible('/inventory/overview', (module) => module !== 'warehouse_store', 'personal'), false);
  assert.equal(routeVisible('/inventory/transfer', can, 'personal'), true);
  assert.equal(routeVisible('/inventory/transfer', (module, action) => !(module === 'stock_transfer' && action === 'create'), 'personal'), false);
  for (const route of ['/inventory/transactions', '/inventory/reorder-alerts']) { assert.equal(routeVisible(route, can, 'personal'), true); assert.equal(routeVisible(route, (module) => module !== 'warehouse_store', 'personal'), false); }
  for (const route of ['/inventory/stock-in', '/inventory/stock-out', '/inventory/audit']) assert.equal(routeVisible(route, can, 'personal'), true);
  assert.equal(routeVisible('/purchase-requisitions', can, 'personal'), true);
  assert.equal(routeVisible('/purchase-requisitions', (module) => module !== 'purchase_requests', 'personal'), false);
  assert.equal(routeVisible('/procurement/rfq/create', can, 'personal'), false);
  assert.equal(routeVisible('/product-master/products', can, 'personal'), true);
  assert.equal(routeVisible('/product-settings/categories', can, 'personal'), true);
  assert.equal(routeVisible('/product-master/products', (module) => module !== 'warehouse_store', 'personal'), false);
  assert.equal(routeVisible('/unknown', can, 'personal'), false);
  assert.equal(routeVisible('/leads', can, 'invalid'), false);
  assert.throws(() => parseSnapshot({ success: true, data: { version: registry.version, role: { key: 'manager' }, roles: registry.roles, modules: registry.modules, actions: registry.actions, permissions: registry.permissions.filter((entry) => entry.roleKey === 'manager') } }), /profile/);
});
