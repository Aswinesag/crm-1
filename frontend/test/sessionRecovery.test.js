import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { setImmediate } from 'node:timers';
import { isCurrentSessionFailure, recoveryOutcome } from '../src/api/sessionRecovery.js';
import { createSocketRecovery } from '../src/api/socketRecovery.js';

const failure = (status, token) => ({ response: { status }, config: { headers: { Authorization: `Bearer ${token}` } } });

test('only a 401 for the current token expires a session', () => {
  assert.equal(isCurrentSessionFailure(failure(401, 'current'), 'current'), true);
  assert.equal(isCurrentSessionFailure(failure(401, 'old'), 'current'), false);
  assert.equal(isCurrentSessionFailure(failure(503, 'current'), 'current'), false);
  assert.equal(isCurrentSessionFailure(failure(401, 'current'), null), false);
  assert.equal(recoveryOutcome(failure(401, 'current'), 'current', 'current'), 'expired');
  assert.equal(recoveryOutcome(failure(503, 'current'), 'current', 'current'), 'retry');
  assert.equal(recoveryOutcome(new Error('network failure'), 'current', 'current'), 'retry');
  assert.equal(recoveryOutcome(failure(401, 'old'), 'old', 'new'), 'stale');
});

test('actual Axios interceptor ignores stale 401s and broadcasts current-session expiration', async () => {
  const require = createRequire(import.meta.url);
  const esbuild = require('esbuild'); const Module = require('node:module');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const bundled = esbuild.buildSync({ entryPoints: [path.join(root, 'src/api/axiosInstance.jsx')], bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', logLevel: 'silent' });
  const compiled = new Module(path.join(root, 'test', 'sessionRecovery.bundle.cjs'));
  compiled.filename = path.join(root, 'test', 'sessionRecovery.bundle.cjs');
  compiled.paths = Module._nodeModulePaths(path.join(root, 'test'));
  compiled._compile(bundled.outputFiles[0].text, compiled.filename);
  const client = compiled.exports.default;
  const oldWindow = globalThis.window, oldStorage = globalThis.localStorage;
  let token = 'old'; const events = [];
  globalThis.localStorage = { getItem: () => token };
  globalThis.window = { dispatchEvent: (event) => events.push(event.type) };
  try {
    let rejectPending;
    client.defaults.adapter = (config) => new Promise((_resolve, reject) => { rejectPending = () => reject({ config, response: { status: 401 } }); });
    const oldRequest = client.get('/protected').catch(() => {});
    await new Promise((resolve) => setImmediate(resolve));
    token = 'new'; rejectPending(); await oldRequest;
    assert.deepEqual(events, []);
    client.defaults.adapter = async (config) => { throw { config, response: { status: 401 } }; };
    await client.get('/protected').catch(() => {});
    assert.deepEqual(events, ['crm-session-expired']);
    events.length = 0;
    await client.post('/auth/login', {}).catch(() => {});
    assert.deepEqual(events, []);
  } finally { globalThis.window = oldWindow; globalThis.localStorage = oldStorage; }
});

test('socket recovery blocks permissions on 503, retries, and reconnects after verification', async () => {
  const events = [], tasks = []; let attempts = 0, connects = 0;
  const recovery = createSocketRecovery({
    connection: { connect: () => { connects++; } }, isCurrent: () => true, getToken: () => 'current',
    verify: async () => { attempts++; if (attempts === 1) throw failure(503, 'current'); },
    notify: (event) => events.push(event), schedule: (task) => { tasks.push(task); return tasks.length; }, cancel: () => {},
  });
  await recovery.check();
  assert.deepEqual(events, ['crm-authorization-unavailable']); assert.equal(tasks.length, 1);
  tasks.shift()(); await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ['crm-authorization-unavailable', 'crm-authorization-recovered']);
  tasks.shift()(); assert.equal(connects, 1);
  recovery.dispose();
});

test('socket recovery neither retries an expired session nor affects a replacement session', async () => {
  const events = [], tasks = []; let token = 'current';
  let rejectVerification;
  const recovery = createSocketRecovery({ connection: { connect: () => assert.fail('must not reconnect') }, isCurrent: () => true, getToken: () => token,
    verify: () => new Promise((_resolve, reject) => { rejectVerification = reject; }), notify: (name) => events.push(name),
    schedule: (task) => { tasks.push(task); return 1; }, cancel: () => {} });
  const pending = recovery.check(); token = 'replacement'; rejectVerification(failure(401, 'current')); await pending;
  assert.deepEqual(events, ['crm-authorization-unavailable']); assert.equal(tasks.length, 0);
  recovery.dispose();
  const current = createSocketRecovery({ connection: { connect: () => assert.fail('must not reconnect') }, isCurrent: () => true, getToken: () => token,
    verify: async () => { throw failure(401, 'replacement'); }, notify: () => {}, schedule: (task) => { tasks.push(task); return 1; }, cancel: () => {} });
  await current.check(); assert.equal(tasks.length, 0); current.dispose();
});

test('a stale successful socket check cannot reconnect or restore permissions for a new session', async () => {
  let token = 'old', resolveVerification; const events = [], tasks = [];
  const recovery = createSocketRecovery({ connection: { connect: () => assert.fail('stale connection') }, isCurrent: () => true, getToken: () => token,
    verify: () => new Promise((resolve) => { resolveVerification = resolve; }), notify: (name) => events.push(name),
    schedule: (task) => { tasks.push(task); return 1; }, cancel: () => {} });
  const pending = recovery.check(); token = 'new'; resolveVerification(); await pending;
  assert.deepEqual(events, ['crm-authorization-unavailable']); assert.equal(tasks.length, 0); recovery.dispose();
});
