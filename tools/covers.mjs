// Builds library/covers.json, the notes each piece's cover is drawn from (js/cover.js). Run after adding pieces:
//   VEROVIO_DIR=/tmp/vrv node tools/covers.mjs        (npm i verovio@6.3.0 there first)
// Pieces that already have a cover keep it; delete covers.json to start over.
import fs from 'fs';
import { createRequire } from 'module';
import { buildSteps } from '../js/score.js';
import { coverOf } from '../js/cover.js';

const dir = process.env.VEROVIO_DIR; if (!dir) { console.log('set VEROVIO_DIR'); process.exit(1); }
const req = createRequire(dir + '/'), load = async f => import('file:///' + req.resolve(f).replace(/\\/g, '/'));
const tk = new (await load('verovio/esm')).VerovioToolkit(await (await load('verovio/wasm-hum')).default());
const lib = new URL('../library/', import.meta.url), out = new URL('covers.json', lib);
const old = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : {}, covers = {};
for (const p of JSON.parse(fs.readFileSync(new URL('catalog.json', lib), 'utf8'))) {
  if (!old[p.id]) { tk.loadData(fs.readFileSync(new URL(p.file, lib), 'utf8')); const { steps, fifths } = buildSteps(tk); old[p.id] = coverOf(steps, fifths); }
  covers[p.id] = old[p.id];
}
fs.writeFileSync(out, JSON.stringify(covers, null, 0).replace(/","/g, '",\n"') + '\n');
console.log(`${Object.keys(covers).length} covers, ${Math.round(fs.statSync(out).size / 1024)} KB`);
