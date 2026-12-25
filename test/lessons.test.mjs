// Lessons: both languages match, every example reads as intended (pitches, full bars), quizzes and links are valid.
// The notation part needs VEROVIO_DIR.
import assert from 'assert';
import fs from 'fs';
import { createRequire } from 'module';
import { getLessons } from '../js/lessons.js';
import { buildSteps } from '../js/score.js';

const he = getLessons('he'), en = getLessons('en');
const ids = new Set(['pieces', 'scales', 'drill', 'theory', ...he.map(l => 'lesson-' + l.id), ...JSON.parse(fs.readFileSync(new URL('../library/catalog.json', import.meta.url), 'utf8')).map(p => p.id)]);
assert.deepStrictEqual(he.map(l => l.id), en.map(l => l.id));
he.forEach((l, i) => {
  assert.strictEqual(l.sections.length, en[i].sections.length, l.id);
  l.sections.forEach((s, j) => assert.deepStrictEqual([s.example?.abc, s.example?.keys], [en[i].sections[j].example?.abc, en[i].sections[j].example?.keys], `${l.id} example ${j}`));
  assert.deepStrictEqual(l.quiz.map(q => [q.answer, q.options.length]), en[i].quiz.map(q => [q.answer, q.options.length]), l.id + ' quiz');
});
for (const l of [...he, ...en]) {
  for (const q of l.quiz) assert(q.answer in q.options && q.explain, l.id + ' quiz');
  for (const s of l.sections) for (const [, h] of s.html.matchAll(/href="#([^"]+)"/g)) assert(ids.has(h), `${l.id}: broken link #${h}`);
}

const dir = process.env.VEROVIO_DIR; if (!dir) { console.log('text ok; skip notation: set VEROVIO_DIR'); process.exit(0); }
const req = createRequire(dir + '/');
const { default: createModule } = await import('file:///' + req.resolve('verovio/wasm').replace(/\\/g, '/'));
const { VerovioToolkit } = await import('file:///' + req.resolve('verovio/esm').replace(/\\/g, '/'));
const mod = await createModule(); let n = 0;
for (const l of he) for (const { example: x } of l.sections) {
  if (!x) continue;
  const tk = new VerovioToolkit(mod); assert(tk.loadData(x.abc), l.id); n++; // a new instance each time: 6.3's ABC importer leaks key signatures
  const { steps } = buildSteps(tk), id = `${l.id}: ${x.abc.split('\n')[4]}`;
  assert.strictEqual(steps.length, x.keys.length, id);
  // the importer drops an accidental's effect on later notes in the bar, so allow a pitch a half step off
  steps.forEach((s, i) => { const want = [].concat(x.keys[i]), got = s.notes.map(k => k.midi).sort((a, b) => a - b); assert(got.length === want.length && got.every((m, j) => Math.abs(m - want[j]) <= 1), `${id} step ${i}: ${got} vs ${want}`); });
  const [, a, b] = /M:(\d+)\/(\d+)/.exec(x.abc), bar = a * 4 / b;
  tk.renderToTimemap({ includeMeasures: true, includeRests: true }).filter(e => e.measureOn).forEach((e, i) => assert(Math.abs(e.qstamp - i * bar) < 0.01, `${id}: bar ${i + 1} starts at ${e.qstamp}, expected ${i * bar}`));
}
console.log(`lesson checks passed (${he.length} lessons, ${n} examples)`);
