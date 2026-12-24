import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import Module from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stylesheet = readFileSync(path.join(root, 'src/css/crm-ui.css'), 'utf8');

test('shared procurement and finance primitives have declared styles', () => {
  for (const name of ['btn', 'btn-primary', 'btn-secondary', 'btn-error', 'btn-outline', 'btn-success', 'btn-warning', 'btn-sm', 'btn-xs', 'input', 'input-bordered', 'select', 'select-bordered', 'textarea', 'textarea-bordered', 'checkbox', 'checkbox-sm', 'radio', 'badge', 'badge-success', 'badge-warning', 'badge-error', 'badge-info', 'badge-lg', 'table-zebra', 'form-control', 'label-text', 'stat', 'stat-title', 'stat-value', 'alert', 'alert-error', 'alert-warning', 'bg-base-100', 'border-base-300', 'text-error', 'link-primary']) {
    assert.match(stylesheet, new RegExp(`\\.${name}(?![\\w-])`), name);
  }
  assert.match(stylesheet, /table\.table\s*\{/);
  assert.match(stylesheet, /:focus-visible/);
  assert.match(readFileSync(path.join(root, 'src/index.css'), 'utf8'), /crm-ui\.css/);
});

const source = `
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import Login from './src/components/Login.jsx';
import ForgotPassword from './src/components/ForgotPassword.jsx';
import ResetPassword from './src/components/ResetPassword.jsx';
const store = configureStore({reducer: (state = {}) => state});
export function render(Component) { return renderToStaticMarkup(<Provider store={store}><MemoryRouter><Component /></MemoryRouter></Provider>); }
export { Login, ForgotPassword, ResetPassword };
`;
const bundle = esbuild.buildSync({ stdin: { contents: source, resolveDir: root, loader: 'jsx' }, jsx: 'automatic', bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', loader: { '.png': 'dataurl' }, logLevel: 'silent' });
const compiled = new Module(path.join(root, 'test/uiPrimitives.bundle.cjs'));
compiled.filename = path.join(root, 'test/uiPrimitives.bundle.cjs');
compiled.paths = Module._nodeModulePaths(path.join(root, 'test'));
compiled._compile(bundle.outputFiles[0].text, compiled.filename);

test('login exposes named password toggle and linked form labels', () => {
  const html = compiled.exports.render(compiled.exports.Login);
  assert.match(html, /aria-label="Show password"/);
  assert.match(html, /aria-controls="login-password"/);
  assert.match(html, /aria-pressed="false"/);
  assert.match(html, /for="login-email"/);
  assert.match(html, /for="login-password"/);
  assert.match(html, /h-10 w-10/);
});

test('password recovery screens have associated labels and high-contrast action classes', () => {
  for (const [component, id] of [[compiled.exports.ForgotPassword, 'recovery-email'], [compiled.exports.ResetPassword, 'reset-password']]) {
    const html = compiled.exports.render(component);
    assert.match(html, new RegExp(`for="${id}"`));
    assert.match(html, /bg-orange-700 text-white/);
  }
});
