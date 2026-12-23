import test from 'node:test';
import assert from 'node:assert/strict';
import { inventoryRequestId } from '../src/pages/inventory/inventoryRequestId.js';

test('transfer retries retain a request ID for personal and company actors', () => {
  for (const profile of ['personal', 'established']) {
    let count = 0;
    const generate = () => `synthetic-${++count}`;
    const first = inventoryRequestId(null, profile, 'transfer', generate);
    assert.equal(inventoryRequestId(first, profile, 'transfer', generate), first);
    assert.equal(count, 1);
    assert.notEqual(inventoryRequestId(null, profile, 'transfer', generate), first);
  }
});

test('existing personal mutation keys remain required and fail closed without a generator', () => {
  for (const mode of ['in', 'out', 'audit']) assert.equal(inventoryRequestId(null, 'personal', mode, () => 'synthetic'), 'synthetic');
  assert.equal(inventoryRequestId(null, 'established', 'in', null), null);
  assert.throws(() => inventoryRequestId(null, 'established', 'transfer', null), /unavailable/);
});
