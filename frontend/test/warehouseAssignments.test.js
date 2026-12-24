import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import Module from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assignmentTypeLabel, assignmentItemLabel, canReviewAssignment, assignmentOwner } from '../src/components/assignmentPresentation.js';

const id = '507f1f77bcf86cd799439011';
test('assignment labels use canonical types and minimal item names', () => {
  assert.equal(assignmentTypeLabel('RawMaterial'), 'Raw material');
  assert.equal(assignmentTypeLabel('constructor'), 'Unknown item type');
  assert.equal(assignmentItemLabel({ materialCode: 'M1', materialName: 'Copper' }), 'M1 — Copper');
  assert.equal(assignmentItemLabel(null), 'Unavailable item');
});
test('only an explicit server review candidate enables the confirmation path', () => {
  assert.equal(canReviewAssignment({ canCreateAssignment: true, itemType: 'RawMaterial', item: { _id: id } }), true);
  for (const row of [null, { canCreateAssignment: false, itemType: 'RawMaterial', item: { _id: id } }, { canCreateAssignment: true, itemType: 'constructor', item: { _id: id } }, { canCreateAssignment: true, itemType: 'RawMaterial', item: { _id: [id] } }]) assert.equal(canReviewAssignment(row), false);
});
test('account, configuration and permission changes give distinct state owners', () => {
  const current = assignmentOwner('token-a', { configurationVersion: 1 }, true);
  assert.notEqual(current, assignmentOwner('token-b', { configurationVersion: 1 }, true));
  assert.notEqual(current, assignmentOwner('token-a', { configurationVersion: 2 }, true));
  assert.notEqual(current, assignmentOwner('token-a', { configurationVersion: 1 }, false));
  assert.equal(assignmentOwner(null, { configurationVersion: 1 }, true), null);
  assert.equal(assignmentOwner('token-a', null, true), null);
});

const require = createRequire(import.meta.url), esbuild = require('esbuild');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = `
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PermissionContext } from './src/permissions/usePermissions.js';
import WarehouseItemAssignments from './src/components/WarehouseItemAssignments.jsx';
export function render(allowed) { global.localStorage = { getItem: () => 'synthetic-token' }; return renderToStaticMarkup(<PermissionContext.Provider value={{ snapshot: {configurationVersion: 1}, can: () => allowed }}><WarehouseItemAssignments warehouse={{_id:'507f1f77bcf86cd799439011', warehouseName:'Fixture warehouse'}} onClose={() => {}} /></PermissionContext.Provider>); }
`;
const bundled = esbuild.buildSync({ stdin: { contents: source, resolveDir: root, loader: 'jsx' }, jsx: 'automatic', bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', logLevel: 'silent' });
const compiled = new Module(path.join(root, 'test', 'warehouseAssignments.bundle.cjs'));
compiled.filename = path.join(root, 'test', 'warehouseAssignments.bundle.cjs'); compiled.paths = Module._nodeModulePaths(path.join(root, 'test')); compiled._compile(bundled.outputFiles[0].text, compiled.filename);
test('initial server rendering shows warehouse, selectors, loading and reconciliation', () => {
  const html = compiled.exports.render(true);
  assert.match(html, /Fixture warehouse/); assert.match(html, /Raw material/); assert.match(html, /Loading assignments/); assert.match(html, /Historical reconciliation/); assert.match(html, /disabled=""[^>]*>Assign/);
  assert.doesNotMatch(compiled.exports.render(false), /Review and assign|Confirm assignment/);
});
