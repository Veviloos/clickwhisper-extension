import assert from 'node:assert/strict';
import { groupChats, titleFrom } from './history.ts';

const now = new Date(2026, 11, 15, 14, 0).getTime();
const at = (daysAgo: number, hour = 9) => new Date(2026, 11, 15 - daysAgo, hour).getTime();
const groups = groupChats([
  { id: 'old', updatedAt: at(60) },
  { id: 'today', updatedAt: at(0) },
  { id: 'yday', updatedAt: at(1, 23) },
  { id: 'week', updatedAt: at(4) },
  { id: 'month', updatedAt: at(20) },
  { id: 'today2', updatedAt: at(0, 12) },
], now);
assert.deepEqual(groups.map((g) => [g.label, g.items.map((c) => c.id)]), [
  ['Today', ['today2', 'today']],
  ['Yesterday', ['yday']],
  ['Previous 7 days', ['week']],
  ['Previous 30 days', ['month']],
  ['Older', ['old']],
]);
assert.equal(groupChats([], now).length, 0);
assert.equal(titleFrom('  hello\n  there '), 'hello there');
assert.equal(titleFrom(''), 'New chat');
assert.ok(titleFrom('x'.repeat(100)).length <= 41);
console.log('history self-check ok');
