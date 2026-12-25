// Hard bars and the practice log.
import assert from 'assert';
import { addPass, hardSpots, logStats } from '../js/progress.js';

let h = addPass({}, 6, 3); h = addPass(h, 7, 1); h = addPass(h, 20, 2); h = addPass(h, 3, 0);
assert.deepStrictEqual(h, { 6: 3, 7: 1, 20: 2 });
assert.deepStrictEqual(hardSpots(h).map(s => [s.a, s.b]), [[6, 7], [20, 20]]); // neighbours join, worst first
h = addPass(addPass(h, 6, 0), 6, 0); assert(!(6 in h), 'two clean passes clear a bar'); // 3 → 1.5 → 0.75
assert.strictEqual(hardSpots(Object.fromEntries(Array.from({ length: 9 }, (_, i) => [i, 1]))).length, 3);
assert(hardSpots(Object.fromEntries(Array.from({ length: 9 }, (_, i) => [i, 1]))).every(s => s.b - s.a < 4));

const now = new Date(2026, 2, 1, 9); // 1 March: the streak crosses a month end
const log = { '2026-03-01': 300, '2026-02-28': 600, '2026-02-27': 60, '2026-02-25': 900, '2026-02-10': 6000 };
assert.deepStrictEqual(logStats(log, now), { today: 5, week: 31, streak: 3 });
assert.strictEqual(logStats({ '2026-02-28': 600 }, now).streak, 1, 'today not played yet: the streak still stands');
assert.deepStrictEqual(logStats({}, now), { today: 0, week: 0, streak: 0 });
console.log('progress checks passed');
