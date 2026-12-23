import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const Module = require('node:module');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = `
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import RouteBoundary from './src/permissions/RouteBoundary.jsx';
import { PermissionContext } from './src/permissions/usePermissions.js';
import Sidebar from './src/components/Sidebar.jsx';
import MatrixTable from './src/permissions/MatrixTable.jsx';
import PRTable from './src/components/PurchaseRequisition/PRTable.jsx';
import BOM from './src/pages/Manufacturing/BOM.jsx';
import Returns from './src/pages/ReturnsAndReplacements/Returns.jsx';
import CreateUser from './src/pages/CreateUser.jsx';
import SimulationControls from './src/pages/DeliveryAndDispatch/SimulationControls.jsx';
import Report from './src/pages/Report.jsx';
import leadReducer, { setLeads, getAllDeletedLeads, setCompanyDetail, clearCompanyDetail, setEngineerTaskCounts } from './src/redux/leadSlice.jsx';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
export function boundary(status, allowed) {
  return renderToStaticMarkup(<MemoryRouter initialEntries={['/invoice-management']}><PermissionContext.Provider value={{status, can: () => allowed, refresh: () => {}}}><RouteBoundary><div>PRIVATE CONTENT</div></RouteBoundary></PermissionContext.Provider></MemoryRouter>);
}
export function sidebar(allowed) {
  return renderToStaticMarkup(<MemoryRouter><PermissionContext.Provider value={{status:'ready', can: () => allowed}}><Sidebar menuOpen={true} setMenuOpen={() => {}} sidebarExpanded={true} setSidebarExpanded={() => {}} /></PermissionContext.Provider></MemoryRouter>);
}
export function inventoryBoundary(scope, profile) {
  return renderToStaticMarkup(<MemoryRouter initialEntries={['/inventory/stock-in']}><PermissionContext.Provider value={{status:'ready', can: () => true, snapshot: {accessProfile: profile, inventoryScope: scope}, refresh: () => {}}}><RouteBoundary><div>INVENTORY ACTION</div></RouteBoundary></PermissionContext.Provider></MemoryRouter>);
}
export function inventorySidebar(scope, profile) {
  return renderToStaticMarkup(<MemoryRouter><PermissionContext.Provider value={{status:'ready', can: () => true, snapshot: {accessProfile: profile, inventoryScope: scope}}}><Sidebar menuOpen={true} setMenuOpen={() => {}} sidebarExpanded={true} setSidebarExpanded={() => {}} /></PermissionContext.Provider></MemoryRouter>);
}
export function table(matrix, roleKey) { return renderToStaticMarkup(<MatrixTable matrix={matrix} roleKey={roleKey} modules={matrix.modules} />); }
export function editableTable(matrix, roleKey) { return renderToStaticMarkup(<MatrixTable matrix={matrix} roleKey={roleKey} modules={matrix.modules} editable={true} pending={{}} onToggle={() => {}} />); }
export function bom(actions) { return renderToStaticMarkup(<MemoryRouter><PermissionContext.Provider value={{status:'ready', can: (module, action) => module === 'bom_engineering' && actions.includes(action)}}><BOM /></PermissionContext.Provider></MemoryRouter>); }
export function returns(actions) { return renderToStaticMarkup(<MemoryRouter><PermissionContext.Provider value={{status:'ready', can: (module, action) => module === 'dispatch' && actions.includes(action)}}><Returns /></PermissionContext.Provider></MemoryRouter>); }
export function createUser(available = []) { const store = configureStore({reducer: (state = {}) => state}); return renderToStaticMarkup(<Provider store={store}><MemoryRouter><PermissionContext.Provider value={{status:'ready', can: () => true, snapshot: { assignableRoles: available, roles: [] }}}><CreateUser /></PermissionContext.Provider></MemoryRouter></Provider>); }
export function simulation(running, allowed) { return renderToStaticMarkup(<SimulationControls running={running} allowed={allowed} onStart={() => {}} onStop={() => {}} />); }
export function report(grants) { const store = configureStore({reducer: (state = { users: { users: [] } }) => state}); return renderToStaticMarkup(<Provider store={store}><PermissionContext.Provider value={{status:'ready', userId:'fixture', token:'fixture', snapshot:{role:{key:'manager'}, configurationVersion:1}, can:(module,action) => grants.includes(module + ':' + action)}}><Report /></PermissionContext.Provider></Provider>); }
export function clearLeadCache() { let state = leadReducer(undefined, { type:'init' }); for (const action of [setLeads([{_id:'lead'}]), getAllDeletedLeads([{_id:'deleted'}]), setCompanyDetail({company:'fixture'}), setEngineerTaskCounts([{_id:'engineer'}]), setLeads([]), getAllDeletedLeads([]), clearCompanyDetail(), setEngineerTaskCounts([])]) state = leadReducer(state, action); return state; }
export function prTable(allowActions) { const store = configureStore({reducer: (state = { users: { currentUser: { _id: '507f1f77bcf86cd799439011' } } }) => state}); const prs = [{ _id: 'a', requisitionNo: 'PR-1', status: 'PENDING', requestedBy: '507f1f77bcf86cd799439012', submittedBy: '507f1f77bcf86cd799439012' }, { _id: 'b', requisitionNo: 'PR-2', status: 'APPROVED' }]; return renderToStaticMarkup(<Provider store={store}><PermissionContext.Provider value={{status:'ready', can: () => true}}><PRTable prs={prs} allowActions={allowActions} onStatus={() => {}} onRFQ={() => {}} /></PermissionContext.Provider></Provider>); }
`;
const bundled = esbuild.buildSync({ stdin: { contents: source, resolveDir: root, loader: 'jsx' }, jsx: 'automatic', bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', loader: { '.png': 'dataurl', '.css': 'text' }, logLevel: 'silent' });
const compiled = new Module(path.join(root, 'test', 'permissionRendering.bundle.cjs'));
compiled.filename = path.join(root, 'test', 'permissionRendering.bundle.cjs');
compiled.paths = Module._nodeModulePaths(path.join(root, 'test'));
compiled._compile(bundled.outputFiles[0].text, compiled.filename);
const { boundary, sidebar, inventoryBoundary, inventorySidebar, table, editableTable, bom, returns, createUser, simulation, prTable, report, clearLeadCache } = compiled.exports;

test('Lead cache reset clears records, deleted records, company and directory counts', () => {
  assert.deepEqual(clearLeadCache(), { leads: [], engineer_taskCounts: [], deletedLeads: [], currentCompanyDetail: null });
});

test('report export controls require both source view and export grants', () => {
  const grants = ['reports:view', 'leads:view', 'reports:export', 'leads:export'];
  const all = report(grants); assert.match(all, /Download PDF/); assert.match(all, /Export Excel/);
  for (const missing of grants) {
    const html = report(grants.filter((grant) => grant !== missing));
    assert.doesNotMatch(html, /Download PDF|Export Excel/, missing);
    if (missing.endsWith(':view')) assert.doesNotMatch(html, /Preview Report/, missing);
  }
});

test('direct route waits for permissions and denies unauthorized or unavailable state', () => {
  assert.match(boundary('loading', true), /Loading permissions/);
  assert.doesNotMatch(boundary('signed-out', true), /Loading permissions|PRIVATE CONTENT/);
  assert.doesNotMatch(boundary('loading', true), /PRIVATE CONTENT/);
  assert.match(boundary('unavailable', true), /unavailable/);
  assert.doesNotMatch(boundary('unavailable', true), /PRIVATE CONTENT/);
  assert.match(boundary('ready', false), /Access denied/);
  assert.doesNotMatch(boundary('ready', false), /PRIVATE CONTENT/);
  assert.match(boundary('ready', true), /PRIVATE CONTENT/);
});

test('returns creation and deletion require their grants; status is read-only', () => {
  const view = returns(['view']);
  assert.doesNotMatch(view, /Create Return|Delete return/);
  const edit = returns(['view', 'create', 'delete']);
  assert.match(edit, /Create Return/); assert.match(edit, /Delete return/);
  assert.doesNotMatch(edit.match(/<tbody>[\s\S]*?<\/tbody>/)?.[0] || '', /<select/);
});

test('user creation does not offer or upload unsupported avatars', () => {
  assert.doesNotMatch(createUser(), /Upload Photo|type="file"/);
});

test('user assignment dropdown renders only backend-provided availability', () => {
  const html = createUser(['Engineer', 'engineer']);
  assert.match(html, /value="Engineer"/); assert.match(html, /value="engineer"/);
  assert.doesNotMatch(html, /value="manager"|value="admin"/);
  assert.doesNotMatch(createUser(), /value="Engineer"|value="engineer"/);
  const roles = require('../../backend/services/rbacRegistryService').ROLES.map((role) => role.key);
  const all = createUser(roles);
  for (const role of roles) assert.match(all, new RegExp(`value="${role}"`));
});

test('matrix table displays missing decisions as unavailable', () => {
  const matrix = { actions: [{ key: 'view', displayName: 'View' }], modules: [{ key: 'x', displayName: 'X' }], decisions: new Map() };
  assert.match(table(matrix, 'engineer'), /aria-label="Unavailable"/);
});

test('read-only purchase requisitions hide approval and RFQ actions', () => {
  assert.doesNotMatch(prTable(false), />Approve<|>Reject<|>Create RFQ</);
  assert.match(prTable(true), />Approve</); assert.match(prTable(true), />Create RFQ</);
});

test('editable matrix renders individual action checkboxes and marks workbook overrides', () => {
  const matrix = { actions: [{ key: 'view', displayName: 'View' }, { key: 'edit', displayName: 'Edit' }], modules: [{ key: 'x', displayName: 'X' }], decisions: new Map([['engineer:x', { view: true, edit: false }]]), overrides: [{ roleKey: 'engineer', moduleKey: 'x', actionKey: 'edit', value: false }] };
  const editable = editableTable(matrix, 'engineer'); const readonly = table(matrix, 'engineer');
  assert.equal((editable.match(/type="checkbox"/g) || []).length, 2);
  assert.match(editable, /aria-label="Customized"/);
  assert.doesNotMatch(readonly, /type="checkbox"/);
});

test('sidebar hides inaccessible modules and displays authorized modules', () => {
  assert.doesNotMatch(sidebar(false), /Invoice Management/);
  assert.match(sidebar(true), /Billing &amp; Finance/);
});

test('Inventory navigation and direct routes require backend-derived resource scope', () => {
  assert.match(inventoryBoundary('company_wide', 'established'), /INVENTORY ACTION/);
  assert.match(inventoryBoundary('warehouse_membership', 'personal'), /INVENTORY ACTION/);
  assert.match(inventoryBoundary('unavailable', 'established'), /Access denied/);
  assert.match(inventoryBoundary(undefined, 'established'), /Access denied/);
  assert.match(inventorySidebar('company_wide', 'established'), />\s*Inventory\s*</);
  assert.doesNotMatch(inventorySidebar('unavailable', 'established'), />\s*Inventory\s*</);
});

test('rendered matrix is read-only and shows each module and action for a selected role', () => {
  const registry = require('../../backend/services/rbacRegistryService').buildRegistryFromWorkbook();
  const matrix = { ...registry, decisions: new Map(registry.permissions.map((entry) => [`${entry.roleKey}:${entry.moduleKey}`, entry.decisions])) };
  const html = table(matrix, 'engineer');
  assert.equal((html.match(/aria-label="(?:Granted|Denied)"/g) || []).length, 240);
  assert.match(html, /Customer Payments/);
  assert.doesNotMatch(html, /<button|<input|<select/);
});

test('browser-only BOM create controls require the explicit create grant', () => {
  assert.doesNotMatch(bom(['view']), /Create BOM/);
  assert.match(bom(['view', 'create']), /Create BOM/);
});

test('simulation controls require dispatch edit whether running or stopped', () => {
  assert.equal(simulation(false, false), '');
  assert.equal(simulation(true, false), '');
  assert.match(simulation(false, true), /Start Simulation/);
  assert.match(simulation(true, true), /Stop Simulation/);
});
