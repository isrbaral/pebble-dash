import assert from 'node:assert/strict';
import { normalizeEntry } from './parser.js';

for (const [field, expected] of [
  ['Shipped: -', 'Waiting'],
  ['Shipped: –', 'Waiting'],
  ['Shipped: —', 'Waiting'],
  ['Shipped: 2026-05-12', 'Shipped'],
  ['Shopped: No', 'Waiting'],
  ['SHOPPED: Yes', 'Shipped'],
  ['Shopped: May 12, 2026', 'Shipped'],
  ['I shopped for a watch', 'Unknown']
]) {
  const body = 'Model: Pebble Round 2\nOrdered: Jan 16, 2026\n' + field;
  const report = normalizeEntry({ body, created:'2026-12-13T00:00:00Z' });
  assert.equal(report.status, expected, field);
  assert.equal(report.body, body);
}
