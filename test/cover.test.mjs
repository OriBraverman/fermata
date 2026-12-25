// Covers: what is drawn matches the notes, and every library piece has one.
import assert from 'assert';
import fs from 'fs';
import { coverOf } from '../js/cover.js';

const n = (midi, dur, hand) => ({ midi, dur, hand }), notes = c => c.split(',')[2].match(/.{6}/g).map(s => [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 36)));
const steps = [{ t: 0, q: 0, measure: 0, notes: [n(69, 500, 'R'), n(45, 1000, 'L')] }, { t: 500, q: 1, measure: 0, notes: [n(72, 500, 'R')] }, { t: 20000, q: 40, measure: 9, notes: [n(45, 1000, 'L')] }];
assert.strictEqual(coverOf(steps, 0).slice(0, 4), '3,1,', 'ends on A with no sharps or flats: A minor');
assert.strictEqual(coverOf(steps, 3).slice(0, 4), '3,0,', 'the same end with three sharps: A major, the same colour');
assert.deepStrictEqual(notes(coverOf(steps)), [[0, 24, 139], [0, 48, 90], [24, 24, 145]]); // start and length in 24ths of a quarter; what comes after the opening is left out

const read = f => JSON.parse(fs.readFileSync(new URL('../library/' + f, import.meta.url), 'utf8')), covers = read('covers.json');
for (const p of read('catalog.json')) assert(notes(covers[p.id] || '0,0,').length > 7, p.id + ' has a cover (run tools/covers.mjs)');
console.log(`cover checks passed (${Object.keys(covers).length} covers)`);
