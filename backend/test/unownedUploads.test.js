const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const unownedUploads = require('../middleware/unownedUploads');

test('unowned historical uploads deny direct access regardless of asserted identity', async (t) => {
  const app = express(); app.use('/uploads', unownedUploads);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  for (const headers of [{}, { authorization: 'Bearer forged', 'x-role': 'super_admin' }]) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/uploads/avatar-test.png`, { headers });
    assert.equal(response.status, 404); assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal((await response.json()).message, 'Attachment not found');
  }
});

test('server mounts restrictive handler rather than public static uploads', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../server.js'), 'utf8');
  assert.match(source, /app\.use\(["']\/uploads["'],\s*unownedUploads\)/);
  assert.doesNotMatch(source, /app\.use\(["']\/uploads["'],\s*express\.static/);
});
