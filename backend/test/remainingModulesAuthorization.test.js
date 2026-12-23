const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const Role = require('../models/Role');
const PermissionRegistry = require('../models/PermissionRegistry');
const Ticket = require('../models/Ticket');
const ActivityLog = require('../models/ActivityLog');
const Lead = require('../models/Lead');
const PurchaseOrder = require('../models/PurchaseOrder');
const { issueSessionToken } = require('../utils/authSession');
const { buildRegistryFromWorkbook } = require('../services/rbacRegistryService');
const tickets = require('../routes/tickets');
const logs = require('../routes/logs');
const reports = require('../routes/reports');
const erpDashboard = require('../routes/dashboard/erpDashboardRoutes');
const dashboard = require('../routes/dashboardRoutes');
const inventoryDashboard = require('../routes/inventoryDashboardRoutes');

const middlewareFor = (router, method, path) => {
  const route = router.stack.find((layer) => layer.route?.path === path && layer.route.methods[method]);
  assert.ok(route, `missing ${method} ${path}`);
  const globals = router.stack.filter((layer) => !layer.route).map((layer) => layer.handle);
  const handlers = route.route.stack.filter((layer) => layer.method === method).map((layer) => layer.handle);
  return [...globals, ...handlers];
};
const assertRoute = (router, method, path, expected) => {
  const handlers = middlewareFor(router, method, path);
  const auth = handlers.findIndex((handle) => handle.name === 'protect');
  const grants = handlers.filter((handle) => handle.rbac).map((handle) => `${handle.rbac.moduleKey}:${handle.rbac.actionKey}`);
  const firstGrant = handlers.findIndex((handle) => handle.rbac);
  assert.ok(auth >= 0 && auth < firstGrant, `${method} ${path}: authentication must run first`);
  assert.deepEqual(grants, expected, `${method} ${path}`);
  assert.ok(firstGrant < handlers.length - 1, `${method} ${path}: authorization must precede controller`);
};

test('remaining module endpoints use exact authenticated canonical permissions', () => {
  assertRoute(tickets, 'post', '/', ['ticket_support:create']);
  assertRoute(tickets, 'get', '/', ['ticket_support:view']);
  assertRoute(tickets, 'get', '/count', ['ticket_support:view']);
  assertRoute(tickets, 'put', '/:id', ['ticket_support:edit']);
  assertRoute(logs, 'get', '/', ['audit_log:view']);
  assertRoute(logs, 'put', '/mark-all-read', ['audit_log:edit']);
  assertRoute(reports, 'post', '/preview', ['reports:view', 'leads:view']);
  for (const path of ['/download/pdf', '/download/excel']) assertRoute(reports, 'post', path, ['reports:view', 'leads:view', 'reports:export', 'leads:export']);
  assertRoute(erpDashboard, 'get', '/summary', ['dashboard:view', 'products:view', 'product_categories:view', 'inventory_stock:view', 'suppliers:view', 'warehouse_store:view', 'purchase_orders:view']);
  assertRoute(erpDashboard, 'get', '/purchase-summary', ['dashboard:view', 'purchase_requests:view', 'purchase_orders:view']);
  assertRoute(erpDashboard, 'get', '/warehouse-summary', ['dashboard:view', 'inventory_stock:view', 'warehouse_store:view']);
  assertRoute(erpDashboard, 'get', '/top-vendors', ['dashboard:view', 'suppliers:view', 'purchase_orders:view']);
  assertRoute(dashboard, 'get', '/summary', ['inventory_stock:view', 'dashboard:view', 'products:view', 'warehouse_store:view']);
  // Company-wide responses additionally check user_management:view inside
  // the conditional scope guard; the bounded response contains no user data.
  assertRoute(dashboard, 'get', '/recent-transactions', ['inventory_stock:view', 'dashboard:view', 'products:view', 'warehouse_store:view']);
  for (const path of ['/stock-overview', '/top-materials', '/low-stock-list']) assertRoute(dashboard, 'get', path, ['inventory_stock:view', 'dashboard:view', 'products:view']);
  assertRoute(dashboard, 'get', '/monthly-report', ['inventory_stock:view', 'dashboard:view']);
  assertRoute(inventoryDashboard, 'get', '/inventory', ['inventory_stock:view', 'dashboard:view', 'products:view', 'warehouse_store:view', 'goods_receipt_grn:view', 'purchase_orders:view']);
});

test('real Express requests enforce grants and deny before ticket, audit, report or dashboard operations', async () => {
  const original = {
    user: User.findById, userFind: User.find, registry: PermissionRegistry.findOne, role: Role.findOne,
    ticketCreate: Ticket.create, ticketCount: Ticket.countDocuments, ticketUpdate: Ticket.findOneAndUpdate, logUpdate: ActivityLog.updateMany,
    leadFind: Lead.find, aggregate: PurchaseOrder.aggregate,
    secret: process.env.JWT_SECRET, adminEmail: process.env.ADMIN_EMAIL,
  };
  const registry = { ...buildRegistryFromWorkbook(), active: true };
  const actor = new mongoose.Types.ObjectId();
  let activeUser = { _id: actor, role: 'Admin', isWork: true }, activeRegistry = registry, inactiveRole = false;
  let created = 0, marked = 0, reportReads = 0, dashboardReads = 0, authenticationReads = 0, registryReads = 0, ticketFilter, reportFilter, ticketOwner = actor;
  process.env.JWT_SECRET = 'remaining-modules-test-secret';
  delete process.env.ADMIN_EMAIL;
  User.findById = () => ({ select: async () => { authenticationReads++; return activeUser; } });
  User.find = () => ({ select: () => ({ lean: async () => { reportReads++; return []; } }) });
  PermissionRegistry.findOne = async () => { registryReads++; if (activeRegistry instanceof Error) throw activeRegistry; return activeRegistry; };
  Role.findOne = async ({ key }) => ({ ...registry.roles.find((entry) => entry.key === key), active: !inactiveRole, registryVersion: registry.version, sourceChecksum: registry.source.checksum });
  Ticket.create = async (data) => { created++; return { ...data, _id: new mongoose.Types.ObjectId() }; };
  Ticket.countDocuments = async () => 4;
  Ticket.findOneAndUpdate = (filter) => ({ populate: async () => { ticketFilter = filter; const scoped = filter.$and[1]; return scoped.user && String(scoped.user) !== String(ticketOwner) ? null : { _id: filter.$and[0]._id, status: 'closed' }; } });
  ActivityLog.updateMany = async () => { marked++; return { modifiedCount: 1 }; };
  Lead.find = (filter) => ({ select: () => ({ sort: () => ({ lean: async () => { reportReads++; reportFilter = filter; return []; } }) }) });
  PurchaseOrder.aggregate = async () => { dashboardReads++; return []; };
  const app = express(); app.use(express.json());
  app.use('/tickets', tickets); app.use('/logs', logs); app.use('/reports', reports); app.use('/erp-dashboard', erpDashboard);
  const server = await new Promise((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (path, method = 'GET', body, token = true) => fetch(`${base}${path}`, {
    method, headers: { ...(token ? { authorization: `Bearer ${issueSessionToken(activeUser)}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  try {
    const ticket = { title: 'Test', description: 'Test', category: 'Test' };
    assert.equal((await request('/tickets', 'POST', ticket, false)).status, 401);
    assert.equal(authenticationReads, 0); assert.equal(registryReads, 0); assert.equal(created, 0);
    activeUser = { _id: actor, role: 'Engineer', isWork: true };
    assert.equal((await request('/tickets', 'POST', ticket)).status, 403); assert.equal(created, 0);
    assert.equal((await request('/logs/mark-all-read', 'PUT', {})).status, 403); assert.equal(marked, 0);
    assert.equal((await request('/tickets/count')).status, 200);
    inactiveRole = true; assert.equal((await request('/tickets/count')).status, 403); inactiveRole = false;
    activeUser = { _id: actor, role: 'Unknown', isWork: true };
    assert.equal((await request('/tickets/count')).status, 403);
    activeUser = { _id: actor, role: 'Admin', isWork: true };
    for (const unavailable of [null, { ...registry, active: false }, { ...registry, version: 'invalid' }, new Error('database offline')]) {
      activeRegistry = unavailable;
      for (const [path, method, body] of [['/tickets', 'POST', ticket], ['/logs/mark-all-read', 'PUT', {}], ['/reports/preview', 'POST', {}], ['/erp-dashboard/top-vendors', 'GET']]) {
        assert.equal((await request(path, method, body)).status, 503, path);
      }
    }
    assert.equal(created, 0); assert.equal(marked, 0); assert.equal(reportReads, 0); assert.equal(dashboardReads, 0);
    // The workbook grants both source permissions to Admin. Returning an
    // Authentication and the first action succeed; the source-action check
    // fails before the controller without changing the workbook matrix.
    for (const [path, method] of [['/reports/download/pdf', 'POST'], ['/erp-dashboard/top-vendors', 'GET']]) {
      let checks = 0;
      PermissionRegistry.findOne = async () => ++checks <= 2 ? registry : null;
      assert.equal((await request(path, method, method === 'POST' ? {} : undefined)).status, 503);
      assert.equal(checks, 3);
    }
    PermissionRegistry.findOne = async () => { registryReads++; if (activeRegistry instanceof Error) throw activeRegistry; return activeRegistry; };
    assert.equal(reportReads, 0); assert.equal(dashboardReads, 0);
    activeRegistry = registry;
    assert.equal((await request('/tickets', 'POST', ticket)).status, 201); assert.equal(created, 1);
    assert.equal((await request('/logs/mark-all-read', 'PUT', {})).status, 200); assert.equal(marked, 1);
    assert.equal((await request('/reports/preview', 'POST', {})).status, 200);
    for (const format of ['pdf', 'excel']) assert.equal((await request(`/reports/download/${format}`, 'POST', {})).status, 200);
    assert.ok(reportReads > 0);
    assert.equal((await request('/erp-dashboard/top-vendors')).status, 200); assert.equal(dashboardReads, 1);
    activeUser = { _id: actor, role: 'Coordinator', isWork: true, name: 'Scoped Coordinator' };
    assert.equal((await request('/erp-dashboard/top-vendors')).status, 403);
    assert.equal(dashboardReads, 1, 'unresolved source scope is denied before aggregation');
    assert.equal((await request(`/tickets/${new mongoose.Types.ObjectId()}`, 'PUT', { status: 'closed', user: new mongoose.Types.ObjectId() })).status, 200);
    assert.equal(String(ticketFilter.$and[1].user), String(actor));
    ticketOwner = new mongoose.Types.ObjectId();
    assert.equal((await request(`/tickets/${new mongoose.Types.ObjectId()}`, 'PUT', { status: 'closed', user: ticketOwner })).status, 404);
    assert.equal(String(ticketFilter.$and[1].user), String(actor), 'request body cannot select a different owner');
    assert.equal((await request('/reports/preview', 'POST', { searchTerm: 'example', userType: 'coordinator' })).status, 200);
    assert.ok(reportFilter.$and.some((entry) => String(entry.coordinator_id) === String(actor)));
    assert.ok(reportFilter.$or, 'search must not overwrite the ownership scope');
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    User.findById = original.user; User.find = original.userFind; PermissionRegistry.findOne = original.registry; Role.findOne = original.role;
    Ticket.create = original.ticketCreate; Ticket.countDocuments = original.ticketCount; Ticket.findOneAndUpdate = original.ticketUpdate; ActivityLog.updateMany = original.logUpdate;
    Lead.find = original.leadFind; PurchaseOrder.aggregate = original.aggregate;
    if (original.secret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = original.secret;
    if (original.adminEmail === undefined) delete process.env.ADMIN_EMAIL; else process.env.ADMIN_EMAIL = original.adminEmail;
  }
});
require('./helpers/mockEmptyPermissionConfiguration');
