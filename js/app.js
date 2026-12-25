import { buildSteps } from './score.js';
import { WaitJudge } from './engine.js';
import { Piano, Mic, listenMidi } from './audio.js';
import { TYPES, keysFor, keyHe, keyEn, scalePiece, drillPiece, spell, spellHe, spellEn } from './scales.js';
import { lang, t, setLang, applyLang } from './i18n.js';
import { addPass, hardSpots, dayKey, logStats } from './progress.js';
import { coverOf, coverColours, drawCover } from './cover.js';

const VRV = 'https://cdn.jsdelivr.net/npm/verovio@6.3.0/dist/';
const $ = s => document.querySelector(s);
const NAMES = () => t('noteNames');
const LEVELS = () => t('levels');
const pTitle = p => (lang === 'en' ? (p.title || p.titleHe) : (p.titleHe || p.title));
const pComposer = p => (lang === 'en' ? (p.composer || p.composerHe) : (p.composerHe || p.composer));
const black = m => [1, 3, 6, 8, 10].includes(m % 12);
const store = { get(k, d) { try { const v = localStorage.getItem('fermata:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem('fermata:' + k, JSON.stringify(v)); } catch { } } };
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const icon = (name, label) => `<svg class="i${name === 'back' ? ' i-back' : ''}"><use href="#i-${name}"/></svg>${label ? `<span>${label}</span>` : ''}`;

applyLang();
$('#levels').querySelectorAll('button').forEach(b => (b.textContent = LEVELS()[+b.dataset.l]));
$('#langBtn').onclick = () => {
  setLang(lang === 'he' ? 'en' : 'he');
  $('#levels').querySelectorAll('button').forEach(b => (b.textContent = LEVELS()[+b.dataset.l]));
  $('#listen').innerHTML = icon('mic', t('listen'));
  $('#demo').innerHTML = icon('play', t('play'));
  $('#tempo').innerHTML = icon('metro', t('tempo'));
  renderLibrary();
  if (pane === 'scales') renderScaleUI();
  if (pane === 'drill') renderDrillBest();
  if (pane === 'theory') { if (!$('#lesson').hidden && curLesson) openLesson(curLesson); else renderLessonList(); }
};

// ---------- settings ----------
const S = Object.assign({ hands: 'both', speed: 80, accomp: true, metro: true, ladder: true, octave: false, fingers: true, sens: 50, zoom: 0, layout: 'page' }, store.get('settings', {}));
if (S.zoom === 46) S.zoom = 0; // 0: automatic, by screen width
const phone = () => innerWidth <= 520, zoom = () => S.zoom || (phone() ? 36 : 46);
const saveS = () => store.set('settings', S);

// ---------- Verovio (Humdrum build only when a .krn file needs it) ----------
const tks = {}, mods = {};
const vrvModule = hum => (mods[hum ? 'hum' : 'std'] ||= Promise.all([import(VRV + (hum ? 'verovio-module-hum.mjs' : 'verovio-module.mjs')), import(VRV + 'verovio.mjs')])
  .then(async ([mod, { VerovioToolkit }]) => ({ module: await mod.default(), VerovioToolkit })));
function toolkit(hum) { const k = hum ? 'hum' : 'std'; return tks[k] ||= vrvModule(hum).then(({ module, VerovioToolkit }) => new VerovioToolkit(module)); }
// a separate Verovio instance for small examples (scale previews, lessons): it never replaces the open
// piece, and Verovio 6.3's ABC importer leaks key signatures between loads within one instance
let snipTk = null;
async function snippet(data, scale = 36) {
  snipTk ||= await Promise.all([import(VRV + 'verovio-module.mjs'), import(VRV + 'verovio.mjs')]).then(async ([mod, { VerovioToolkit }]) => new VerovioToolkit(await mod.default()));
  snipTk.setOptions({ scale, breaks: 'none', adjustPageWidth: true, adjustPageHeight: true, header: 'none', footer: 'none', pageMarginTop: 10, pageMarginBottom: 10, pageMarginLeft: 10, pageMarginRight: 10 });
  return snipTk.loadData(data) ? snipTk.renderToSVG(1) : '';
}

// ---------- imported files (IndexedDB) ----------
const idb = () => new Promise((res, rej) => { const r = indexedDB.open('fermata', 1); r.onupgradeneeded = () => r.result.createObjectStore('files', { keyPath: 'id' }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function dbAll() { try { const d = await idb(); return await new Promise(r => { const q = d.transaction('files').objectStore('files').getAll(); q.onsuccess = () => r(q.result); q.onerror = () => r([]); }); } catch { return []; } }
async function dbPut(v) { const d = await idb(); return new Promise(r => { const t = d.transaction('files', 'readwrite'); t.objectStore('files').put(v); t.oncomplete = r; }); }
async function dbDel(id) { const d = await idb(); return new Promise(r => { const t = d.transaction('files', 'readwrite'); t.objectStore('files').delete(id); t.oncomplete = r; }); }

// ---------- library ----------
let catalog = [], mine = [], covers = {}, level = 0, style = '', loaded = false;
const SHELVES = ['romantic', 'ragtime', 'folk', 'baroque', 'modern', 'classical', 'etude', 'holiday'];
async function loadLibrary() {
  const get = async f => (await fetch(f)).json(), cat = () => get('library/catalog.json');
  [catalog, covers] = await Promise.all([cat().catch(cat).catch(() => []), get('library/covers.json').catch(() => ({}))]); // a weak connection gets a second try
  // songs kept only on this computer (local/, not on GitHub): their own catalog, if it's there
  try { catalog.push(...(await get('local/catalog.json')).map(p => ({ ...p, local: true }))); } catch { }
  mine = await dbAll(); loaded = true; renderLibrary(); fromHash();
}
// your own files and local songs get their cover the first time you open them
const coverFor = id => covers[id] || store.get('cover:' + id);
// covers are drawn as they come near the screen
const near = new IntersectionObserver(es => es.forEach(({ isIntersecting, target: c }) => { if (isIntersecting) { near.unobserve(c); drawCover(c, coverFor(c.dataset.cover), { done: +(c.dataset.done ?? 1) }); } }), { rootMargin: '300px' });
function tile(p, own, done) {
  const best = store.get('tempo:' + p.id), tag = p.local ? t('localTag') : best ? t('tempoBest', best) : '';
  return `<button class="tile" data-id="${esc(p.id)}" data-own="${own ? 1 : ''}" title="${esc(p.title)}"><span class="cover"><canvas data-cover="${esc(p.id)}"${done == null ? '' : ` data-done="${done}"`}></canvas>${tag ? `<span class="tag">${esc(tag)}</span>` : ''}</span>
    <b>${esc(pTitle(p))}</b><small>${esc([pComposer(p) || t('importedFallback'), LEVELS()[p.level]].filter(Boolean).join(' · '))}</small>
    ${own ? `<span class="del" data-del="1" role="button" aria-label="${esc(t('deleteAria'))}">${icon('trash')}</span>` : ''}</button>`;
}
const arrow = (d, name) => `<button class="btn icon arrow" data-go="${d}" aria-label="${esc(t(name + 'Aria'))}"><svg class="i i-${d < 0 ? 'back' : 'next'}"><use href="#i-back"/></svg></button>`;
const shelf = (title, tiles, more = '') => `<section class="shelf"><div class="sect"><h2>${esc(title)}</h2>${more}${tiles.length > 5 ? arrow(-1, 'prev') + arrow(1, 'next') : ''}</div><div class="row">${tiles.join('')}</div></section>`;
// the piece you are in the middle of; for a newcomer, what this is
function renderHero(r, p) {
  const el = $('#hero'), cover = coverFor(p ? p.id : 'chopin-etude-10-1'), title = p ? pTitle(p) : t('heroTitle'), { today, week, streak } = logStats(store.get('log', {}));
  el.className = p ? '' : 'new'; el.style.setProperty('--cbg', coverColours(cover).bg);
  el.innerHTML = `<canvas aria-hidden="true"></canvas><div class="txt">${p ? `<small>${esc(t('recentTitle'))}</small>` : ''}<h1${title.length > 26 ? ' class="long"' : ''}>${esc(title)}</h1><p>${esc(p ? pComposer(p) || '' : t('heroBody'))}</p>
    <div class="go">${p ? `<button class="btn" data-id="${esc(p.id)}" data-own="${p.data ? 1 : ''}">${icon('play', esc(t('keepPlaying')))}</button><span>${r.bar ? esc(t('barOf', r.bar, r.of)) : Math.round(r.pct * 100) + '%'}</span>` : `<small>${esc([t('heroChip1'), t('heroChip2'), t('heroChip3'), t('countChip', catalog.length)].join(' · '))}</small>`}</div>
    ${week ? `<div id="log">${t('logLine', today, week, streak)}</div>` : ''}</div>`;
  drawCover(el.querySelector('canvas'), cover, { size: 540, disc: true, done: p ? r.pct : 1 });
}
function renderLibrary() {
  const q = $('#q').value.trim().toLowerCase();
  const ok = p => (!level || p.level === level) && (!style || p.style?.split(' ').includes(style)) && (!q || [p.title, p.titleHe, p.composer, p.composerHe].some(s => s && s.toLowerCase().includes(q)));
  const list = catalog.filter(ok), wall = !!(q || style);
  const recent = store.get('recent', []).map(r => ({ r, p: catalog.find(c => c.id === r.id) || mine.find(c => c.id === r.id) })).filter(x => x.p);
  $('#hero').hidden = !loaded || wall; if (loaded && !wall) renderHero(recent[0]?.r, recent[0]?.p);
  $('#mine').hidden = !mine.length || !!style; $('#mineGrid').innerHTML = mine.filter(p => !q || p.title.toLowerCase().includes(q)).map(p => tile(p, true)).join('');
  if (!list.length) $('#lib').innerHTML = `<p class="foot">${esc(t(loaded ? 'noPieces' : 'loadingShort'))}</p>`;
  // one wall while searching or inside a style; otherwise a shelf for each style, and first what you played lately
  else if (wall) $('#lib').innerHTML = `<div class="sect">${style ? `<h2>${esc(t('styles')[style])}</h2>` : ''}<span>${esc(t('piecesCount', list.length))}</span>${style ? `<button class="btn" data-style="">${esc(t('allStyles'))}</button>` : ''}</div><div class="wall">${list.map(p => tile(p)).join('')}</div>`;
  else {
    const local = list.filter(p => p.local), rest = recent.slice(1).filter(x => ok(x.p));
    $('#lib').innerHTML = (rest.length ? shelf(t('recentShelf'), rest.map(({ r, p }) => tile(p, !!p.data, r.pct))) : '') + (local.length ? shelf(t('localTag'), local.map(p => tile(p))) : '')
      + SHELVES.map(k => [k, list.filter(p => p.style?.split(' ').includes(k))]).filter(([, ps]) => ps.length).map(([k, ps]) => shelf(t('styles')[k], ps.slice(0, 16).map(p => tile(p)), `<button class="btn" data-style="${k}">${esc(t('showAll', ps.length))}</button>`)).join('');
  }
  document.querySelectorAll('canvas[data-cover]').forEach(c => near.observe(c));
}
$('#q').oninput = renderLibrary;
$('#levels').onclick = e => { const b = e.target.closest('button'); if (!b) return; level = +b.dataset.l; $('#levels').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); renderLibrary(); };
$('#lib').onclick = e => {
  const s = e.target.closest('[data-style]'), a = e.target.closest('[data-go]');
  if (s) { style = s.dataset.style; renderLibrary(); scrollTo(0, 0); }
  if (a) { const row = a.closest('.shelf').querySelector('.row'); row.scrollBy({ left: a.dataset.go * (lang === 'he' ? -1 : 1) * row.clientWidth * 0.8, behavior: 'smooth' }); }
};
document.addEventListener('click', async e => {
  const c = e.target.closest('[data-id]'); if (!c) return;
  if (e.target.closest('[data-del]')) { const p = mine.find(x => x.id === c.dataset.id); if (await ask(t('confirmDelete', p.title))) { await dbDel(p.id); localStorage.removeItem('fermata:cover:' + p.id); mine = await dbAll(); renderLibrary(); } return; }
  openPiece(c.dataset.own ? mine.find(x => x.id === c.dataset.id) : catalog.find(x => x.id === c.dataset.id), !!c.dataset.own);
});
$('#file').onchange = async e => {
  for (const f of e.target.files) {
    const ext = f.name.split('.').pop().toLowerCase();
    const data = ext === 'mxl' ? await f.arrayBuffer() : await f.text();
    await dbPut({ id: 'own-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6), title: f.name.replace(/\.[^.]+$/, ''), format: ext, data });
  }
  e.target.value = ''; mine = await dbAll(); style = ''; renderLibrary(); $('#mine').scrollIntoView({ block: 'center' });
};
function ask(text) { return new Promise(r => { $('#confirmText').textContent = text; $('#confirm').hidden = false; $('#confirmYes').onclick = () => { $('#confirm').hidden = true; r(true); }; $('#confirmNo').onclick = () => { $('#confirm').hidden = true; r(false); }; }); }

// ---------- practice state ----------
let P = null;            // { meta, tk, steps, measures, own }
let idx = 0, mistakes = 0, startedAt = 0, loops = 0;
let ctx = null, piano = null, mic = null, demoTimer = null, autoTimer = null, wakeLock = null;
const judge = new WaitJudge();
const appPlayed = new Map(), appBegan = new Map(); // key -> when the app's own note of it ends / began (so the mic ignores it)
const keyEls = new Map();

function audio() { if (!ctx) { ctx = new (window.AudioContext || window.webkitAudioContext)(); piano = new Piano(ctx); piano.load(); } if (ctx.state === 'suspended') ctx.resume(); return ctx; }
// play key m for dur seconds, starting `delay` seconds from now
function sound(m, dur, delay = 0) {
  audio(); piano.play(m, Math.min(dur, 2), 0.7, ctx.currentTime + delay);
  const start = performance.now() + delay * 1000;
  appPlayed.set(m, Math.max(appPlayed.get(m) || 0, start + Math.min(dur, 2) * 1000)); appBegan.set(m, start);
  appStarts.push(start); while (appStarts.length > 64) appStarts.shift();
}
// when the app's own notes start: a strike heard right then is the speakers, not the player
const appStarts = [];
let seenStrikeT = -1e9, userStrikeT = -1e9;

// the piece's colour and disc on the practice bar (and the phone's own status bar)
function dress(cover) {
  const { bg } = coverColours(cover); $('#practice').style.setProperty('--cbg', bg); document.querySelector('meta[name="theme-color"]').content = bg;
  drawCover($('#disc'), cover, { size: 46, disc: true, bold: 1.4 });
}
async function openPiece(meta, own) {
  stopDemo(); clearTimeout(autoTimer); barEnd();
  $('#library').hidden = true; $('#practice').hidden = false; $('#done').hidden = true;
  dress(coverFor(meta.id)); $('#title').textContent = $('#title').title = pTitle(meta); $('#composer').textContent = lang === 'en' ? (pComposer(meta) || '') : [meta.composerHe || meta.composer, meta.titleHe && meta.title].filter(Boolean).join(' · ');
  $('#loading').hidden = false; $('#loading .spin').hidden = false; $('#loadingText').textContent = t('loadingScore'); $('#score').innerHTML = '';
  $('#credit').innerHTML = meta.source ? `<a href="${esc(meta.source)}" target="_blank" rel="noopener">${esc(new URL(meta.source).hostname)}</a> · ${esc(meta.license || '')}${meta.hasFingering ? ' · ' + esc(t('editorFingering')) : ''}` : meta.scale || meta.drill ? esc(t('creditGenerated')) : esc(t('creditImported'));
  if (!own) history.replaceState(null, '', '#' + meta.id); // a link straight to this piece
  try {
    const fmt = meta.format || meta.file.split('.').pop();
    const tk = await toolkit(fmt === 'krn');
    let data = own ? meta.data : null;
    if (!own) { const r = await fetch((meta.local ? 'local/' : 'library/') + meta.file); data = fmt === 'mxl' ? await r.arrayBuffer() : await r.text(); }
    if (typeof data === 'string') data = data.replace(/<(part-name|part-abbreviation)([^>]*)>[^<]*</g, '<$1$2><').replace(/\*Ipiano/g, '*') // "Piano" before the first staff only takes room
      .replace(/(<words[^>]*>)[\s=\ue000-\uf8ff]*[=\ue000-\uf8ff]\s*\d*\s*(?=<\/words>)/g, '$1'); // music-font symbols typed as text would show as empty boxes
    tk.setOptions({ breaks: 'auto' });
    const ok = fmt === 'mxl' ? tk.loadZipDataBuffer(data) : tk.loadData(data);
    if (!ok) throw new Error('load');
    const { steps, measures, hasFingering, fifths } = buildSteps(tk);
    if (!steps.length) throw new Error('empty');
    P = { meta, tk, steps, measures, own, hasFingering, cover: coverFor(meta.id) || coverOf(steps, fifths) };
    if (!covers[meta.id] && !meta.scale && !meta.drill) store.set('cover:' + meta.id, P.cover);
    dress(P.cover);
  } catch (err) {
    $('#loadingText').textContent = t('loadError'); $('#loading .spin').hidden = true; console.error(err); return;
  }
  $('#loopFrom').value = barName(0); $('#loopTo').value = barName(Math.min(3, P.measures.length - 1)); $('#loopBtn').setAttribute('aria-pressed', false); LD = null;
  hints = !meta.drill; wrongHere = 0; stepTimes = [];
  $('#status').hidden = !mic?.on; if (mic?.on) $('#heard').textContent = t('playHighlighted');
  document.querySelector('.controls .seg:not(.spd)').hidden = !!(meta.scale || meta.drill); // the exercise already fixes the hands
  $('#tempo').hidden = $('#loopBtn').hidden = !!meta.drill; // reading drills are about finding the note, not timing
  buildKeyboard(); renderScore(); renderLoop();
  const saved = meta.scale || meta.drill ? 0 : store.get('pos:' + meta.id, 0);
  idx = 0; mistakes = 0; startedAt = 0; loops = 0; $('#miss').textContent = 0;
  setStep(saved < P.steps.length ? saved : 0);
}
function leavePractice() {
  stopDemo(); clearTimeout(autoTimer); barEnd(); stopListening(); $('#practice').hidden = true; $('#library').hidden = false; renderLibrary();
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.body).backgroundColor;
}
// back to the section the exercise came from
$('#back').onclick = () => { leavePractice(); showPane(P?.meta.scale ? 'scales' : P?.meta.drill ? 'drill' : 'pieces'); };
// routing: #<piece-id>, #scales, #drill, #theory, #lesson-<id>
function fromHash() {
  const id = decodeURIComponent(location.hash.slice(1));
  if (['pieces', 'scales', 'drill', 'theory'].includes(id)) { if (!$('#practice').hidden) leavePractice(); return showPane(id, false); }
  if (id.startsWith('lesson-')) { if (!$('#practice').hidden) leavePractice(); showPane('theory', false); return openLesson(id.slice(7)); }
  const p = id && catalog.find(c => c.id === id); if (p && P?.meta.id !== id) openPiece(p, false);
}
addEventListener('hashchange', fromHash);

// ---------- score rendering ----------
function renderScore() {
  const tk = P.tk, w = $('#scorewrap').clientWidth - 8;
  tk.setOptions({ scale: zoom(), pageWidth: Math.max(600, Math.round(w * 100 / zoom())), pageHeight: 60000, adjustPageHeight: true, adjustPageWidth: S.layout === 'line',
    breaks: S.layout === 'line' ? 'none' : 'auto', header: 'none', footer: 'none', pageMarginLeft: 40, pageMarginRight: 40, pageMarginTop: 40, pageMarginBottom: 40, svgAdditionalAttribute: [] });
  tk.setOptions({ spacingLinear: 0.25 }); tk.redoLayout();
  let html = ''; for (let p = 1; p <= tk.getPageCount(); p++) html += tk.renderToSVG(p);
  // some exported files lay out far too tightly (notes on top of each other): widen the spacing
  if (S.layout === 'page' && P.measures.length / Math.max(1, (html.match(/class="system"/g) || []).length) > 6) {
    tk.setOptions({ spacingLinear: 0.5 }); tk.redoLayout(); html = ''; for (let p = 1; p <= tk.getPageCount(); p++) html += tk.renderToSVG(p);
  }
  $('#score').innerHTML = html; $('#loading').hidden = true;
  if (S.fingers && hints) addFingerLabels();
  $('#score').querySelectorAll('g.fing').forEach(g => (g.style.display = S.fingers && hints ? '' : 'none'));
  // editors often hide dozens of bare metronome marks to shape rubato; show only the first one
  [...$('#score').querySelectorAll('g.tempo')].filter(g => !/[A-Za-z֐-׿]{2}/.test(g.textContent)).slice(1).forEach(g => (g.style.display = 'none'));
  markBars(); highlight(true);
}
// tint the looped bars, and draw a thin line above the ones that are hard for you
function markBars() {
  document.querySelectorAll('#score .mark-loop, #score .mark-hard').forEach(el => el.remove());
  const [a, b] = loopOn() ? loopRange() : [1, 0], hard = new Set(hardList().flatMap(s => P.measures.slice(s.a, s.b + 1))), todo = [];
  P.measures.forEach((m, i) => {
    const loop = i >= a && i <= b; if (!loop && !hard.has(m)) return;
    const g = document.getElementById(m.id), lines = g ? [...g.querySelectorAll(':scope > .staff > path')] : []; if (!lines.length) return;
    const top = lines[0].getBBox(), end = lines[lines.length - 1].getBBox(), sp = lines[1] ? lines[1].getBBox().y - top.y : 180;
    if (loop) todo.push([g, 'mark-loop', top.x, top.y - sp * 2, top.width, end.y - top.y + sp * 4]);
    if (hard.has(m)) todo.push([g, 'mark-hard', top.x + sp / 2, top.y - sp * 2.4, top.width - sp, sp * 0.4]);
  });
  for (const [g, cls, x, y, width, height] of todo) {
    const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect'); r.setAttribute('class', cls);
    for (const [k, v] of Object.entries({ x, y, width, height })) r.setAttribute(k, v);
    g.prepend(r);
  }
}
// draw computed fingers for notes the score gives none
function addFingerLabels() {
  // measure every notehead first, then insert: interleaving reads and writes re-lays out the page each time
  const todo = [];
  for (const s of P.steps) for (const hand of ['R', 'L']) {
    // a chord's fingers go in one stack, above the top note or below the bottom one, in the order of the notes
    const heads = [];
    for (const n of s.notes) {
      if (n.hand !== hand || !n.auto || !n.finger) continue;
      const g = document.getElementById(n.id); if (!g) continue;
      const b = (g.querySelector('.notehead') || g).getBBox(); if (b.height) heads.push([g, b, n]);
    }
    if (heads.length) todo.push(heads.sort((x, y) => (hand === 'R' ? x[2].midi - y[2].midi : y[2].midi - x[2].midi)));
  }
  for (const heads of todo) {
    const R = heads[0][2].hand === 'R', edge = R ? Math.min(...heads.map(h => h[1].y)) : Math.max(...heads.map(h => h[1].y + h[1].height));
    heads.forEach(([g, b, n], i) => {
      const t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      t.setAttribute('class', 'afing'); t.setAttribute('x', b.x + b.width / 2); t.setAttribute('font-size', b.height * 1.15);
      t.setAttribute('y', R ? edge - b.height * (0.5 + i) : edge + b.height * (1.1 + i)); t.textContent = n.finger;
      g.appendChild(t);
    });
  }
}
let lit = [];
function highlight(scroll) {
  lit.forEach(el => el.classList.remove('cur-R', 'cur-L')); lit = [];
  const s = P.steps[idx]; if (!s) return;
  for (const n of s.notes) { const el = document.getElementById(n.id); if (el) { el.classList.add('cur-' + n.hand); lit.push(el); } }
  if (scroll && lit[0]) {
    const wrap = $('#scorewrap'), r = lit[0].getBoundingClientRect(), wr = wrap.getBoundingClientRect();
    const sys = lit[0].closest('g.system'), sr = sys ? sys.getBoundingClientRect() : r;
    if (S.layout === 'line') { if (r.left < wr.left + 80 || r.right > wr.right - 80) wrap.scrollBy({ left: r.left - wr.left - wr.width * 0.3, behavior: 'smooth' }); }
    else if (sr.top < wr.top || sr.bottom > wr.bottom - 10) wrap.scrollBy({ top: sr.top - wr.top - 12, behavior: 'smooth' });
  }
}
$('#score').addEventListener('click', e => { // tap a note to start from there
  const g = e.target.closest('g.note'); if (!g || !P) return;
  const i = P.steps.findIndex(s => s.notes.some(n => n.id === g.id)); if (i >= 0) { stopDemo(); setStep(i); }
});
let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => P && !$('#practice').hidden && renderScore(), 250); });

// ---------- keyboard ----------
function buildKeyboard() {
  const ms = P.steps.flatMap(s => s.notes.map(n => n.midi)); let lo = Math.min(...ms), hi = Math.max(...ms);
  lo -= lo % 12; hi += 11 - hi % 12; if (hi - lo < 35) { lo = Math.max(21, lo - 12); hi = Math.min(108, lo + 47); }
  const kb = $('#kb'); kb.innerHTML = ''; keyEls.clear();
  const whites = []; for (let m = lo; m <= hi; m++) if (!black(m)) whites.push(m);
  const W = whites.length, bw = 100 / W * 0.6;
  for (let m = lo; m <= hi; m++) {
    const el = document.createElement('div'); el.dataset.m = m; el.innerHTML = '<span class="badge"></span>';
    if (black(m)) { el.className = 'key bk'; el.style.left = (whites.indexOf(m + 1) / W * 100 - bw / 2) + '%'; el.style.width = bw + '%'; }
    else { el.className = 'key wk'; if (m % 12 === 0) el.insertAdjacentHTML('beforeend', `<span class="nm">${NAMES()[0]}${Math.floor(m / 12) - 1}</span>`); }
    kb.appendChild(el); keyEls.set(m, el);
  }
  kb.style.width = W * 13 + 'px'; // on a narrow screen the keys keep a readable width, and the keyboard scrolls to where you play
}
function showTargets(force = false) {
  keyEls.forEach(el => el.classList.remove('tgt', 'R', 'L'));
  const s = P.steps[idx]; if (!s || (!hints && !force)) return;
  for (const n of s.notes) { const el = keyEls.get(n.midi); if (!el) continue; el.classList.add('tgt', n.hand); el.querySelector('.badge').textContent = S.fingers ? n.finger : ''; }
  const wrap = $('#kb').parentElement, w = wrap.clientWidth; if ($('#kb').offsetWidth <= w) return;
  const xs = s.notes.map(n => keyEls.get(n.midi)?.offsetLeft).filter(x => x !== undefined), lo = Math.min(...xs) - 20, hi = Math.max(...xs) + 34;
  if (lo < wrap.scrollLeft || hi > wrap.scrollLeft + w) wrap.scrollTo({ left: (lo + hi - w) / 2, behavior: 'smooth' });
}
function flash(m, cls, ms = 300) { const el = keyEls.get(m); if (!el) return; el.classList.add(cls); setTimeout(() => el.classList.remove(cls), ms); }
$('#kb').addEventListener('pointerdown', e => { const k = e.target.closest('.key'); if (!k) return; e.preventDefault(); const m = +k.dataset.m; flash(m, 'down', 150); sound(m, 0.8); input([m], 'tap'); });

// ---------- wait-mode flow ----------
// scales and drills already contain only the hands you chose for them
const playable = n => P?.meta.scale || P?.meta.drill || S.hands === 'both' || n.hand === S.hands;
// drills: no hints on the keyboard or in the score; after two wrong tries the right key lights up briefly
let hints = true, wrongHere = 0, stepTimes = [], stepShownAt = 0;
const loopOn = () => $('#loopBtn').getAttribute('aria-pressed') === 'true';
// bar numbers as printed in the score (a pickup bar is often "0") → measure indices
const barIndex = (num, last) => { const all = P.measures.map((m, i) => (parseInt(m.n) === num ? i : -1)).filter(i => i >= 0); return all.length ? (last ? all[all.length - 1] : all[0]) : Math.min(P.measures.length - 1, Math.max(0, num - 1)); };
const loopRange = () => { const a = barIndex(+$('#loopFrom').value, false), b = Math.max(a, barIndex(+$('#loopTo').value, true)); return [a, b]; };
const targetsOf = s => [...new Set(s.notes.filter(playable).map(n => n.midi))];
const prevKeys = () => (idx > 0 ? [...new Set(P.steps[idx - 1].notes.map(n => n.midi))] : []); // still sounding: yours and the accompaniment

function showStep(i) {
  idx = i; const s = P.steps[idx];
  $('#pos').innerHTML = s ? t('measurePos', esc(P.measures[s.measure]?.n ?? s.measure + 1), P.measures.length) : '';
  $('#progBar').style.width = (idx / P.steps.length * 100) + '%';
  showTargets(); highlight(true);
}
function setStep(i) {
  clearTimeout(autoTimer); showStep(i);
  const s = P.steps[idx]; stepShownAt = performance.now(); wrongHere = 0;
  if (!s) return;
  if (idx % 8 === 0 && !P.meta.scale && !P.meta.drill) {
    store.set('pos:' + P.meta.id, idx);
    store.set('recent', [{ id: P.meta.id, pct: idx / P.steps.length, bar: P.measures[s.measure]?.n, of: P.measures.length }, ...store.get('recent', []).filter(r => r.id !== P.meta.id)].slice(0, 8));
  }
  const tg = targetsOf(s);
  judge.setTarget(tg, S.octave && !P.meta.drill, performance.now()); // reading drills need the exact octave
  mic?.detector?.setTargets(tg, prevKeys());
  if (!tg.length) {
    // only the other hand plays here: go straight to your next note, and let the other hand
    // sound in the background with its own timing (stepping through it looked like skipping)
    let j = idx, guard = 0;
    while (j >= 0 && P.steps[j] && !targetsOf(P.steps[j]).length && guard++ < P.steps.length) {
      const sj = P.steps[j], delay = Math.max(0, (sj.t - s.t) / 1000 * 100 / S.speed);
      if (S.accomp && delay < 8) sj.notes.forEach(n => sound(n.midi, n.dur / 1000 * 100 / S.speed, delay));
      j = nextIndex(j);
    }
    if (j < 0 || guard >= P.steps.length) return finish();
    return setStep(j);
  }
}
// the step after i (wrapping inside an active loop), or -1 at the end of the piece
function nextIndex(i) {
  let next = i + 1;
  if (loopOn()) { const [a, b] = loopRange(); const nm = P.steps[next]?.measure; if (next >= P.steps.length || nm > b) { next = P.steps.findIndex(s => s.measure >= a); loops++; } }
  return next >= P.steps.length ? -1 : next;
}
function advance() { const next = nextIndex(idx); if (next < 0) return finish(); setStep(next); }
// ---------- practice memory: hard bars per piece, and minutes per day ----------
let barNow = -1, barStep = 0, barBad = 0, lastPlayT = 0;
// step i played, with `bad` slips; moving to another bar (or looping back) closes the pass through the last one
function barPass(i, bad) {
  if (P.meta.scale || P.meta.drill) return;
  const m = P.steps[i].measure; if (m !== barNow || i < barStep) barEnd();
  barNow = m; barStep = i; barBad += bad;
}
function barEnd() { if (P && barNow >= 0) store.set('hard:' + P.meta.id, addPass(store.get('hard:' + P.meta.id, {}), barNow, barBad)); barNow = -1; barBad = 0; }
const barName = i => parseInt(P.measures[i].n) || i + 1;
const hardList = () => hardSpots(store.get('hard:' + P.meta.id, {})).filter(s => P.measures[s.b]);
// in the loop strip (with a word on what will appear there), and at the end of a run, where the hardest one is the next thing to do
function renderHard() {
  const spots = hardList(), name = s => t('hardBar', barName(s.a), barName(s.b)), btn = (s, cls, text) => `<button class="btn${cls}" data-a="${s.a}" data-b="${s.b}">${esc(text)}</button>`;
  const strip = $('#loopbar .hard'), end = $('#done .hard');
  strip.hidden = !!(P.meta.scale || P.meta.drill); strip.innerHTML = spots.length ? `<span>${esc(t('hardLbl'))}</span>` + spots.map(s => btn(s, '', name(s))).join('') : `<span>${esc(t('hardNone'))}</span>`;
  end.hidden = !spots.length; end.innerHTML = spots.map((s, i) => (i ? btn(s, '', name(s)) : btn(s, ' primary', t('hardGo', name(s))))).join('');
}
document.querySelectorAll('.hard').forEach(el => (el.onclick = e => { const b = e.target.closest('button'); if (b) { $('#done').hidden = true; openLoop(+b.dataset.a, +b.dataset.b); } }));

// ---------- the loop strip: bars a to b, your hard bars, and the speed ladder ----------
let LD = null; // the ladder: { lo: the slowest speed so far, msg: how the last round went }
const loopStart = () => Math.max(0, P.steps.findIndex(s => s.measure >= loopRange()[0]));
function openLoop(a, b) {
  $('#loopFrom').value = barName(a); $('#loopTo').value = barName(b); $('#loopBtn').setAttribute('aria-pressed', true);
  stopDemo(); togglePanel(false); mistakes = 0; $('#miss').textContent = 0; LD = null; renderLoop(); markBars(); setStep(loopStart());
}
function closeLoop() { stopDemo(); $('#loopBtn').setAttribute('aria-pressed', false); renderLoop(); markBars(); setStep(idx); }
function renderLoop() {
  $('#practice').classList.toggle('run', !!TM); $('#loopbar').hidden = !loopOn(); if (!loopOn()) return;
  renderHard();
  const lo = Math.min(LD?.lo ?? 100, S.speed, 100);
  $('#ladderNow').textContent = S.speed + '%'; $('#ladderMsg').textContent = $('#ladderSub').textContent = LD?.msg || t('ladderHint');
  $('#rungs').innerHTML = Array.from({ length: Math.ceil((100 - lo) / 5) + 1 }, (_, i) => { const v = lo + i * 5; return `<i class="${v + 5 <= S.speed ? 'ok' : v <= S.speed ? 'now' : ''}"></i>`; }).join('');
}
// time at the piano: the gaps between right notes, not counting breaks
function logPlay() {
  const now = Date.now(), gap = (now - lastPlayT) / 1000; lastPlayT = now; if (gap > 10) return;
  const log = store.get('log', {}), d = dayKey(new Date()); log[d] = +((log[d] || 0) + gap).toFixed(3); store.set('log', log);
}
// stuck: much slower than your own usual pace here
function stuck(ms) { if (ms < 2500 || stepTimes.length < 8) return false; const s = [...stepTimes].sort((a, b) => a - b); return ms > 4 * s[s.length >> 1]; }

// debug log of what the microphone hears and what the judge decides: window.__fermata.log
const LOG = []; const log = e => { LOG.push(e); if (LOG.length > 600) LOG.shift(); };
let lastMistakeT = -1e9;
// keys played by the user (mic onsets, MIDI or tapping); fr = the detector frame for the mic
function input(keys, src, fr) {
  if (!P || demoTimer || !P.steps[idx]) return;
  if (TM) return tempoInput(keys, src, fr);
  const now = performance.now(), step = idx;
  const r = judge.feed(keys, now, fr?.db, src === 'mic' ? 110 : 0, src === 'mic' ? userStrikeT : null);
  r.hit.forEach(m => flash(m, 'hit', 250));
  let wrong = r.wrong;
  // through the mic, count a mistake only for a real strike: a fresh attack, nothing expected was hit,
  // the wrong key is the loudest sound, and at most one per attack
  if (src === 'mic') wrong = fr.attack && !r.hit.length && now - lastMistakeT > 350 ? wrong.filter(m => fr.db[m] >= fr.maxDb - 3).slice(0, 1) : [];
  if (wrong.length) {
    lastMistakeT = now; mistakes += wrong.length; $('#miss').textContent = mistakes; wrong.forEach(m => flash(m, 'bad', 400)); barPass(step, wrong.length);
    if (!hints && ++wrongHere >= 2) { showTargets(true); setTimeout(() => { if (idx === step) showTargets(); }, 1300); }
  }
  log({ t: Math.round(now), src, step, want: targetsOf(P.steps[step]), keys, hit: r.hit, wrong, accepted: r.accepted, stale: r.stale });
  if (r.accepted) {
    if (!startedAt) startedAt = performance.now();
    logPlay(); barPass(step, stuck(now - stepShownAt) ? 1 : 0);
    stepTimes.push(now - stepShownAt);
    if (!hints) { const m = P.steps[step].notes[0].midi; $('#status').hidden = false; $('#heard').textContent = t('correctNote', `${NAMES()[m % 12]}${Math.floor(m / 12) - 1}`); }
    const s = P.steps[idx];
    if (S.accomp && S.hands !== 'both') s.notes.filter(n => !playable(n)).forEach(n => sound(n.midi, n.dur / 1000 * 100 / S.speed));
    advance();
  }
}
function finish() {
  store.set('pos:' + P.meta.id, 0); $('#progBar').style.width = '100%';
  store.set('recent', store.get('recent', []).filter(r => r.id !== P.meta.id));
  const secs = startedAt ? Math.round((performance.now() - startedAt) / 1000) : 0;
  $('#done h3').textContent = t('doneWellDone'); $('#dSteps').textContent = P.steps.length; $('#dSteps').nextElementSibling.textContent = t('statSteps'); lastTempo = false; $('#dTime').textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`; $('#dMiss').textContent = mistakes;
  if (P.meta.drill && stepTimes.length) { // drills: average time per note, and your best for this drill
    const avg = stepTimes.slice(1).reduce((a, b) => a + b, 0) / Math.max(1, stepTimes.length - 1) / 1000;
    $('#dTime').textContent = t('secsShort', avg.toFixed(1)); $('#dTime').nextElementSibling.textContent = t('statPerNote');
    const best = store.get('best:' + P.meta.id); if (!best || avg < best) store.set('best:' + P.meta.id, +avg.toFixed(2));
  } else $('#dTime').nextElementSibling.textContent = t('statTime');
  barEnd(); renderHard(); drawCover($('#doneDisc'), P.cover, { size: 132, disc: true }); $('#done').hidden = false;
}
$('#again').onclick = () => {
  $('#done').hidden = true; mistakes = 0; startedAt = 0; $('#miss').textContent = 0; stepTimes = [];
  if (P.meta.drill) return startDrill(); // a fresh set of notes
  if (lastTempo) { setStep(TMfrom); return tempoStart(); }
  setStep(0);
};
$('#toLib').onclick = () => { $('#done').hidden = true; $('#back').click(); };
$('#restart').onclick = () => { stopDemo(); mistakes = 0; startedAt = 0; $('#miss').textContent = 0; setStep(loopOn() ? loopStart() : 0); };

// ---------- demo playback ----------
$('#demo').onclick = () => {
  if (demoTimer) { stopDemo(); return setStep(idx); } // keep practising from where playback stopped
  if (TM) { tempoStop(); setStep(idx); }
  audio(); const from = idx; let i = idx; const [a, b] = loopRange();
  $('#demo').innerHTML = icon('stop', t('stop'));
  const step = () => {
    const s = P.steps[i];
    if (!s || (loopOn() && s.measure > b)) { stopDemo(); setStep(from); return; }
    idx = i; showTargets(); highlight(true);
    s.notes.forEach(n => sound(n.midi, n.dur / 1000 * 100 / S.speed));
    const nx = P.steps[i + 1]; i++;
    demoTimer = setTimeout(step, nx ? (nx.t - s.t) * 100 / S.speed : 800);
  };
  clearTimeout(autoTimer); demoTimer = -1; step();
};
function stopDemo() { if (TM) tempoStop(); if (demoTimer) { clearTimeout(demoTimer); demoTimer = null; $('#demo').innerHTML = icon('play', t('play')); } }

// ---------- tempo mode: the score moves on by itself at the chosen speed, and you play along ----------
// A note counts when you play it within ±WIN ms of its time. Mic onsets arrive about LAT ms after the
// strike (FFT window + confirmation frame), so they're moved back by that much.
const WIN = 220, LAT = 120; // ponytail: fixed latency estimate; add a calibration slider if timing feels off on some devices
let TM = null, TMfrom = 0, lastTempo = false;
$('#tempo').onclick = () => { if (TM) { tempoStop(); setStep(idx); } else tempoStart(); };
async function tempoStart(msg = '') {
  stopDemo(); audio(); $('#done').hidden = true; togglePanel(false);
  if (!mic?.on && !midiOn) { await startListening(); if (!mic?.on) return; }
  const [, b] = loopRange(), from = loopOn() ? loopStart() : idx;
  let end = P.steps.length; if (loopOn()) { const e = P.steps.findIndex(s => s.measure > b); if (e > from) end = e; }
  const k = 100 / S.speed, s0 = P.steps[from];
  // the length of a quarter note, from the first two steps that are apart
  let qms = 600; for (let i = from + 1; i < end; i++) { const dq = P.steps[i].q - P.steps[i - 1].q; if (dq > 0) { qms = (P.steps[i].t - P.steps[i - 1].t) / dq; break; } }
  qms *= k;
  const firstBeat = Math.ceil(s0.q - 1e-6) - 4; // four clicks before the first note
  const t0 = performance.now() + (s0.q - firstBeat) * qms + 150;
  const T = i => t0 + (P.steps[i].t - s0.t) * k;
  document.querySelectorAll('#score .tm-ok, #score .tm-miss').forEach(el => el.classList.remove('tm-ok', 'tm-miss'));
  TM = { from, end, T, t0, qms, beat: firstBeat, q0: s0.q, sched: from, next: from, graded: from, got: new Map(), ok: 0, n: 0, timer: 0, started: false };
  TMfrom = from; mistakes = 0; $('#miss').textContent = 0; TM.res = new Map();
  $('#fall').hidden = false; cancelAnimationFrame(fallRaf); fallRaf = requestAnimationFrame(drawFall);
  $('#tempo').classList.add('on'); $('#tempo').innerHTML = icon('stop', t('stop'));
  if (loopOn()) LD = { lo: Math.min(LD?.lo ?? 100, S.speed), msg };
  renderLoop(); showStep(from);
  TM.timer = setInterval(tempoTick, 20); tempoTick();
}
function tempoStop() {
  if (!TM) return; clearInterval(TM.timer); TM = null; cancelAnimationFrame(fallRaf); $('#fall').hidden = true;
  $('#tempo').classList.remove('on'); $('#tempo').innerHTML = icon('metro', t('tempo')); renderLoop();
}
// a short noise tick: the mic's tonality check ignores it, so it never sounds like a key
let tickBuf = null;
function click(delay, strong) {
  if (!tickBuf) { tickBuf = ctx.createBuffer(1, ctx.sampleRate * 0.03, ctx.sampleRate); const d = tickBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.004)); }
  const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = tickBuf; g.gain.value = strong ? 0.9 : 0.5; s.connect(g).connect(ctx.destination); s.start(ctx.currentTime + delay);
}
function tempoTick() {
  const now = performance.now(), { T, end } = TM, ahead = now + 120;
  // the count-in, then the beat
  for (let at; (at = TM.t0 + (TM.beat - TM.q0) * TM.qms) < ahead && (TM.beat < TM.q0 || (S.metro && TM.sched < end)); TM.beat++)
    if (at > now - 20) click(Math.max(0, at - now) / 1000, TM.beat < TM.q0);
  if (now < TM.t0 - 60) { $('#status').hidden = false; $('#heard').textContent = t('readyCount', Math.ceil((TM.t0 - now) / TM.qms)); }
  else if (!TM.started) { TM.started = true; $('#heard').textContent = t('go'); }
  // the other hand, on time
  for (; TM.sched < end && T(TM.sched) < ahead; TM.sched++) {
    const s = P.steps[TM.sched], d = Math.max(0, T(TM.sched) - now) / 1000;
    if (S.accomp) s.notes.filter(n => !playable(n)).forEach(n => sound(n.midi, n.dur / 1000 * 100 / S.speed, d));
  }
  // the cursor moves to your next note once the one before it is due (and at most 600 ms early)
  while (TM.next < end) {
    const i = TM.next; if (!targetsOf(P.steps[i]).length) { TM.next++; continue; }
    if (i > TM.from && now < Math.max(T(i - 1), T(i) - 600)) break;
    showStep(i); mic?.detector?.setTargets(targetsOf(P.steps[i]), prevKeys()); TM.next++;
  }
  // grade each note once its window has closed
  while (TM.graded < end && now > T(TM.graded) + WIN) tempoGrade(TM.graded++);
  if (TM.graded >= end) tempoFinish();
}

// falling notes above the keyboard: every note falls onto its key and reaches it when it's due; its length
// is how long to hold it. Yours in the hand's colour with the finger, the other hand faint.
let fallRaf = 0;
function drawFall() {
  if (!TM) return;
  const cv = $('#fall'), dpr = devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  const now = performance.now(), ahead = Math.max(1800, Math.min(4000, TM.qms * 4)), px = h / ahead, k = 100 / S.speed;
  const css = getComputedStyle(document.documentElement), col = v => css.getPropertyValue(v).trim();
  const left = cv.getBoundingClientRect().left, rects = new Map(), rect = m => { if (!rects.has(m)) { const el = keyEls.get(m); rects.set(m, el && el.getBoundingClientRect()); } return rects.get(m); };
  // beat lines
  g.fillStyle = 'rgba(255,255,255,.08)';
  for (let b = Math.ceil(TM.q0 + (now - TM.t0) / TM.qms); ; b++) { const y = h - (TM.t0 + (b - TM.q0) * TM.qms - now) * px; if (y < 0) break; g.fillRect(0, y, w, 1); }
  g.font = `700 ${Math.round(Math.min(15, w / 60))}px Rubik, sans-serif`; g.textAlign = 'center';
  for (let i = Math.max(TM.from, TM.graded - 12); i < TM.end; i++) {
    const dt = TM.T(i) - now; if (dt > ahead) break;
    const res = TM.res.get(i);
    for (const n of P.steps[i].notes) {
      const r = rect(n.midi); if (!r) continue;
      const len = Math.max(6, n.dur * k * px - 2), y = h - dt * px - len; if (y > h) continue;
      const mine = playable(n), x = r.left - left + 1.5, bw = r.width - 3;
      g.globalAlpha = mine ? (res === undefined ? 1 : 0.45) : 0.22;
      g.fillStyle = !mine ? '#fff' : res === false ? col('--bad') : TM.got.get(i)?.has(n.midi) ? col('--gold') : col(n.hand === 'L' ? '--lh' : '--rh');
      g.beginPath(); g.roundRect(x, y, bw, len, Math.min(5, bw / 3)); g.fill();
      if (mine && S.fingers && n.finger && len > 16) { g.fillStyle = '#fff'; g.fillText(n.finger, x + bw / 2, y + len - 5); }
    }
  }
  g.globalAlpha = 1; g.fillStyle = col('--gold'); g.fillRect(0, h - 2, w, 2); // the "now" line, on the keys
  fallRaf = requestAnimationFrame(drawFall);
}
function tempoGrade(i) {
  const s = P.steps[i], need = targetsOf(s); if (!need.length) return;
  const got = TM.got.get(i), ok = !!got && need.every(m => got.has(m));
  TM.n++; if (ok) TM.ok++; TM.res.set(i, ok); barPass(i, ok ? 0 : 1);
  for (const n of s.notes) if (playable(n)) document.getElementById(n.id)?.classList.add(ok ? 'tm-ok' : 'tm-miss');
}
const same = (a, b) => a === b || (S.octave && !P.meta.drill && (a - b) % 12 === 0);
function tempoInput(keys, src, fr) {
  const now = performance.now(), at = now - (src === 'mic' ? LAT : 0), hit = [];
  for (const m of keys) {
    // the nearest note in time that wants this key and hasn't had it yet
    let best = -1, bd = WIN;
    for (let i = TM.graded; i < TM.end && TM.T(i) < at + WIN; i++) {
      const d = Math.abs(TM.T(i) - at), w = targetsOf(P.steps[i]).find(w => same(m, w));
      if (w !== undefined && d <= bd && !TM.got.get(i)?.has(w)) { best = i; bd = d; }
    }
    if (best < 0) continue;
    const w = targetsOf(P.steps[best]).find(w => same(m, w));
    if (!TM.got.has(best)) TM.got.set(best, new Set()); TM.got.get(best).add(w); hit.push(m); flash(m, 'hit', 250);
    const d = at - TM.T(best); $('#heard').textContent = Math.abs(d) < 70 ? t('onTime') : d < 0 ? t('tooEarly') : t('tooLate');
  }
  if (hit.length) logPlay();
  let wrong = keys.filter(m => !hit.includes(m));
  if (src === 'mic') wrong = fr.attack && !hit.length && now - lastMistakeT > 350 ? wrong.filter(m => fr.db[m] >= fr.maxDb - 3).slice(0, 1) : [];
  if (wrong.length) { lastMistakeT = now; mistakes += wrong.length; $('#miss').textContent = mistakes; wrong.forEach(m => flash(m, 'bad', 400)); }
  log({ t: Math.round(now), src, tempo: true, keys, hit, wrong });
}
function tempoFinish() {
  const { ok, n, from, end } = TM; tempoStop(); lastTempo = true; barEnd();
  const pct = n ? Math.round(ok / n * 100) : 0;
  if (pct >= 90 && from === 0 && end === P.steps.length && S.hands === 'both' && !P.meta.scale && S.speed > store.get('tempo:' + P.meta.id, 0)) store.set('tempo:' + P.meta.id, S.speed);
  // a loop goes round again: faster after a clean run, slower after a rough one, until it's clean at full speed (or you stopped playing)
  if (loopOn() && S.ladder && ok && !(pct >= 90 && S.speed >= 100)) {
    const was = S.speed; setSpeed(was + (pct >= 90 ? 5 : pct < 60 ? -5 : 0)); markBars();
    return tempoStart(t('ladderMsg', ok, n, S.speed, S.speed - was));
  }
  $('#done h3').textContent = pct >= 90 ? t('doneGreat') : pct >= 70 ? t('doneNice') : t('doneKeepGoing');
  $('#dSteps').textContent = `${ok}/${n}`; $('#dSteps').nextElementSibling.textContent = t('statOnTime');
  $('#dTime').textContent = pct + '%'; $('#dTime').nextElementSibling.textContent = t('statAccuracy', S.speed);
  $('#dMiss').textContent = mistakes; renderHard(); drawCover($('#doneDisc'), P.cover, { size: 132, disc: true }); $('#done').hidden = false;
}

// ---------- microphone ----------
$('#listen').onclick = () => (mic?.on ? stopListening() : startListening());
async function startListening() {
  const note = $('#notice'); note.hidden = true;
  if (!navigator.mediaDevices?.getUserMedia) { note.textContent = t('micHttpsError'); note.hidden = false; return; }
  audio();
  mic = new Mic(ctx, r => {
    $('#listen').style.setProperty('--lvl', Math.min(1, r.rms * 12).toFixed(2));
    if (demoTimer) return;
    const now = performance.now();
    if (r.strikeT !== seenStrikeT) { // a new key strike: yours, unless the app started a note just then
      seenStrikeT = r.strikeT;
      if (!appStarts.some(s => r.strikeT >= s - 20 && r.strikeT <= s + 220)) { userStrikeT = r.strikeT; log({ t: Math.round(now), src: 'strike', at: Math.round(r.strikeT) }); }
    }
    // ignore what the app itself is playing (accompaniment / taps) and its octaves. A key you're expected to
    // play only while the app's note an octave away is starting: the detector tells its own strike from overtones
    const tg = new Set(P?.steps[idx] ? targetsOf(P.steps[idx]) : []);
    const keys = r.onsets.filter(m => ![0, 12, -12, 19, 24].some(d => (appPlayed.get(m - d) || 0) > now - 150 && (!d || !tg.has(m) || now - appBegan.get(m - d) < 250)));
    if (keys.length) $('#heard').textContent = t('hearingNote', keys.slice(0, 4).map(m => NAMES()[m % 12] + (Math.floor(m / 12) - 1)).join(' '));
    if (r.checked.length) log({ t: Math.round(now), src: 'frame', on: r.checked.map(([m, ton]) => `${m}:${(r.db[m] - r.maxDb).toFixed(0)}:${ton}${r.onsets.includes(m) ? '' : 'x'}`), max: Math.round(r.maxDb), floor: Math.round(r.floor), atk: r.attack, rms: +r.rms.toFixed(4) });
    if (keys.length) input(keys, 'mic', r);
  });
  try { await mic.start({ aboveFloorDb: 20 - S.sens / 100 * 12 }); }
  catch { note.textContent = t('micDeniedError'); note.hidden = false; mic = null; return; }
  if (P?.steps[idx]) mic.detector.setTargets(targetsOf(P.steps[idx]), prevKeys());
  $('#listen').innerHTML = icon('stop', t('listening')); $('#listen').classList.add('on'); $('#heard').textContent = t('playHighlighted'); $('#status').hidden = false;
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { }
}
function stopListening() {
  mic?.stop(); mic = null; try { wakeLock?.release(); } catch { } wakeLock = null;
  $('#listen').innerHTML = icon('mic', t('listen')); $('#listen').classList.remove('on'); $('#listen').style.removeProperty('--lvl'); $('#status').hidden = true;
}
let midiOn = false;
listenMidi((m) => { if (!P || $('#practice').hidden) return; flash(m, 'down', 150); input([m], 'midi'); }, names => { midiOn = names.length > 0; $('#midiState').textContent = names.length ? 'MIDI: ' + names.join(', ') : ''; });

// ---------- controls ----------
document.querySelectorAll('[data-hands]').forEach(b => {
  b.setAttribute('aria-pressed', b.dataset.hands === S.hands);
  b.onclick = () => { S.hands = b.dataset.hands; saveS(); document.querySelectorAll('[data-hands]').forEach(x => x.setAttribute('aria-pressed', x === b)); if (P) setStep(idx); };
});
document.querySelectorAll('[data-layout]').forEach(b => {
  b.setAttribute('aria-pressed', b.dataset.layout === S.layout);
  b.onclick = () => { S.layout = b.dataset.layout; saveS(); document.querySelectorAll('[data-layout]').forEach(x => x.setAttribute('aria-pressed', x === b)); if (P) renderScore(); };
});
function togglePanel(open) {
  const p = $('#panel'); open ??= p.hidden; p.hidden = !open; $('#setBtn').setAttribute('aria-expanded', open);
  if (open) p.style.setProperty('--panel-top', ($('.controls').getBoundingClientRect().bottom - $('#practice').getBoundingClientRect().top) + 'px');
}
$('#setBtn').onclick = () => togglePanel();
$('#scorewrap').addEventListener('pointerdown', () => togglePanel(false));
// opens on the bars it had, or on four bars from where you are
$('#loopBtn').onclick = () => {
  if (loopOn()) return closeLoop();
  const m = P.steps[idx]?.measure ?? 0, [a, b] = loopRange(); if (m >= a && m <= b) openLoop(a, b); else openLoop(m, Math.min(m + 3, P.measures.length - 1));
};
$('#ladderGo').onclick = () => { S.ladder = $('#ladder').checked = true; saveS(); LD = null; if (S.speed >= 100) setSpeed(70); tempoStart(); }; // from full speed there is nowhere to go up
// the bar you change stays inside the piece, and pushes the other end when they meet
const loopEdit = id => { const last = P.measures.length - 1, v = barIndex(+$('#' + id).value, id === 'loopTo'); let [a, b] = [barIndex(+$('#loopFrom').value, false), barIndex(+$('#loopTo').value, true)]; if (a > b) a = b = Math.min(last, v); openLoop(a, b); };
$('#loopFrom').onchange = $('#loopTo').onchange = e => loopEdit(e.target.id);
$('#loopbar').addEventListener('click', e => {
  const b = e.target.closest('[data-for]'); if (!b) return; const id = b.dataset.for;
  $('#' + id).value = barName(Math.max(0, Math.min(P.measures.length - 1, barIndex(+$('#' + id).value, id === 'loopTo') + +b.dataset.d))); loopEdit(id);
});
const bindRange = (id, key, fmt) => { const el = $('#' + id); el.value = S[key]; if (fmt) fmt(); el.oninput = () => { S[key] = +el.value; saveS(); fmt?.(); }; };
bindRange('speed', 'speed', () => { $('#speedV').textContent = $('#spdV').textContent = S.speed + '%'; if (P) renderLoop(); });
// −/+ on the practice screen, 5% at a time
document.querySelector('.spd').onclick = e => { const b = e.target.closest('[data-d]'); if (b) setSpeed(S.speed + +b.dataset.d); };
function setSpeed(v) { $('#speed').value = Math.max(30, Math.min(130, v)); $('#speed').oninput(); }
bindRange('sens', 'sens', () => { if (mic?.detector) mic.detector.aboveFloorDb = 20 - S.sens / 100 * 12; });
const bindCheck = (id, key, after) => { const el = $('#' + id); el.checked = S[key]; el.onchange = () => { S[key] = el.checked; saveS(); after?.(); }; };
bindCheck('accomp', 'accomp');
bindCheck('metro', 'metro');
bindCheck('ladder', 'ladder');
bindCheck('octave', 'octave', () => P && setStep(idx));
bindCheck('fingers', 'fingers', () => P && (renderScore(), showTargets()));
$('#zoomIn').onclick = () => { S.zoom = Math.min(90, zoom() + 6); saveS(); renderScore(); };
$('#zoomOut').onclick = () => { S.zoom = Math.max(22, zoom() - 6); saveS(); renderScore(); };

// ---------- sections ----------
let pane = 'pieces';
function showPane(name, push = true) {
  pane = name;
  document.querySelectorAll('.tabs button').forEach(b => (b.dataset.pane === name ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  document.querySelectorAll('.pane').forEach(p => (p.hidden = p.id !== 'pane-' + name));
  if (push) history.replaceState(null, '', name === 'pieces' ? location.pathname : '#' + name);
  if (name === 'scales') renderScaleUI();
  if (name === 'drill') renderDrillBest();
  if (name === 'theory') { $('#lesson').hidden = true; $('#lessonList').hidden = false; renderLessonList(); }
}
document.querySelector('.tabs').onclick = e => { const b = e.target.closest('button[data-pane]'); if (b) showPane(b.dataset.pane); };
const segValue = id => $(`#${id} [aria-pressed="true"]`)?.dataset.v;
document.querySelectorAll('#scHands, #scOct, #drClef, #drRange, #drCount').forEach(seg => seg.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; seg.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b));
  if (seg.id.startsWith('sc')) renderScaleUI();
}));

// ---------- scales ----------
const SC = Object.assign({ type: 'major', key: 'C' }, store.get('scale', {}));
async function renderScaleUI() {
  const kn = lang === 'en' ? keyEn : keyHe, sp = lang === 'en' ? spellEn : spellHe;
  $('#scType').innerHTML = Object.entries(TYPES).map(([k, tp]) => `<button data-t="${k}" aria-pressed="${k === SC.type}">${esc(lang === 'en' ? tp.en : tp.he)}</button>`).join('');
  const keys = keysFor(SC.type); if (!keys.includes(SC.key)) SC.key = keys[0];
  $('#scKeys').innerHTML = keys.map(k => `<button data-k="${k}" aria-pressed="${k === SC.key}">${esc(kn(k))}</button>`).join('');
  const hands = segValue('scHands'), oct = +segValue('scOct'), piece = scalePiece(SC.key, SC.type, hands, oct);
  $('#scTitle').textContent = pTitle(piece);
  if (SC.type === 'chromatic') $('#scInfo').innerHTML = t('chromaticInfo');
  else {
    const notes = spell(SC.key, SC.type, 4), stepNames = t('stepNames'), pattern = TYPES[SC.type].steps.map(s => stepNames[s]).join(' · ');
    const accs = notes.slice(0, 7).filter(n => n.alter);
    const accText = accs.length ? `<b>${esc(accs[0].alter > 0 ? t('sharpsCount', accs.length) : t('flatsCount', accs.length))}</b>${SC.type === 'harmonic' || SC.type === 'melodic' ? t('includingRaised') : ''}` : `<b>${esc(t('noAcc'))}</b>`;
    $('#scInfo').innerHTML = `<b>${esc(t('scaleNotesLbl'))}</b> ${notes.map(n => esc(sp(n.letter, n.alter))).join(' – ')}<br><b>${esc(t('scaleStepsLbl'))}</b> ${esc(pattern)}<br>`
      + (TYPES[SC.type].letters ? '' : accText)
      + (SC.type === 'melodic' ? t('melodicNote') : '');
  }
  store.set('scale', SC);
  $('#scSvg').innerHTML = `<span class="muted">${esc(t('loadingShort'))}</span>`;
  try { $('#scSvg').innerHTML = await snippet(piece.data, 30); } catch { $('#scSvg').textContent = ''; }
}
$('#scType').onclick = e => { const b = e.target.closest('button'); if (b) { SC.type = b.dataset.t; renderScaleUI(); } };
$('#scKeys').onclick = e => { const b = e.target.closest('button'); if (b) { SC.key = b.dataset.k; renderScaleUI(); } };
$('#scGo').onclick = () => openPiece(scalePiece(SC.key, SC.type, segValue('scHands'), +segValue('scOct')), true);

// ---------- note-reading drill ----------
function startDrill() {
  const opts = { clef: segValue('drClef'), range: segValue('drRange'), count: +segValue('drCount'), accidentals: $('#drAcc').checked, seed: Date.now() };
  openPiece(drillPiece(opts), true);
}
$('#drGo').onclick = startDrill;
$('#drAcc').onchange = renderDrillBest;
function renderDrillBest() {
  const id = `drill-${segValue('drClef')}-${segValue('drRange')}-${$('#drAcc').checked ? 'acc' : 'nat'}`, best = store.get('best:' + id);
  $('#drBest').textContent = best ? t('drBest', best) : '';
}
document.querySelectorAll('#drClef, #drRange').forEach(s => s.addEventListener('click', renderDrillBest));

// ---------- theory ----------
let LESSONS_MOD = null, curLesson = null;
const lessons = async () => (LESSONS_MOD ||= await import('./lessons.js').catch(() => null))?.getLessons(lang) || [];
async function renderLessonList() {
  curLesson = null;
  const ls = await lessons();
  $('#lessons').innerHTML = ls.length ? ls.map((l, i) => `<a class="lesson-card" href="#lesson-${esc(l.id)}"><span class="num">${i + 1}</span><span class="ttl">${esc(l.title)}</span><span class="sub">${esc(l.summary || '')}</span></a>`).join('')
    : `<p class="foot">${esc(t('lessonsUnavailable'))}</p>`;
}
async function openLesson(id) {
  const ls = await lessons(), i = ls.findIndex(l => l.id === id), l = ls[i]; if (!l) return renderLessonList();
  curLesson = id;
  $('#lessonList').hidden = true; const el = $('#lesson'); el.hidden = false;
  // lesson HTML is our own bundled content (lessons.js), limited to p/b/em/ul/ol/li/br
  el.innerHTML = `<a class="btn" href="#theory" style="align-self:flex-start">${icon('back')}<span>${esc(t('allLessons'))}</span></a>
    <h2>${esc(l.title)}</h2>
    ${l.sections.map((s, si) => `<section><h3>${esc(s.heading)}</h3>${s.html}
      ${s.example ? `<div class="ex"><div class="paper" data-ex="${si}"><span class="muted">${esc(t('loadingShort'))}</span></div><div class="bar2"><button class="btn" data-play="${si}">${icon('play', t('play'))}</button><span>${esc(s.example.caption || '')}</span></div></div>` : ''}</section>`).join('')}
    ${l.quiz?.length ? `<section class="quiz"><h3>${esc(t('checkYourself'))}</h3>${l.quiz.map((q, qi) => `<div class="q" data-q="${qi}"><b>${esc(q.q)}</b><div class="opts2">${q.options.map((o, oi) => `<button class="btn" data-o="${oi}">${esc(o)}</button>`).join('')}</div><div class="why" hidden>${esc(q.explain || '')}</div></div>`).join('')}</section>` : ''}
    <div class="lessnav">${ls[i - 1] ? `<a class="btn" href="#lesson-${esc(ls[i - 1].id)}">${icon('back')}<span>${esc(ls[i - 1].title)}</span></a>` : '<span></span>'}
      ${ls[i + 1] ? `<a class="btn primary" href="#lesson-${esc(ls[i + 1].id)}"><span>${esc(ls[i + 1].title)}</span></a>` : ''}</div>`;
  scrollTo(0, 0);
  for (const box of el.querySelectorAll('[data-ex]')) { const ex = l.sections[+box.dataset.ex].example; try { box.innerHTML = await snippet(ex.abc, 40); ex.steps = buildSteps(snipTk).steps; } catch { box.textContent = ''; } }
  el.onclick = e => {
    const p = e.target.closest('[data-play]');
    if (p) { // the pitches come from `keys` (the ABC importer gets some accidentals wrong), the rhythm from the score, at about 92 a minute
      const { keys = [], steps } = l.sections[+p.dataset.play].example, st = steps?.length === keys.length ? steps : null; audio();
      keys.forEach((k, j) => [].concat(k).forEach(m => sound(m, st ? Math.max(...st[j].notes.map(n => n.dur)) * 1.3 / 1000 : 0.9, st ? st[j].t * 1.3 / 1000 : j * 0.55))); return;
    }
    const o = e.target.closest('[data-o]'); if (!o) return;
    const qEl = o.closest('[data-q]'), q = l.quiz[+qEl.dataset.q], ok = +o.dataset.o === q.answer;
    o.classList.add(ok ? 'ok' : 'no'); if (ok) { qEl.querySelectorAll('[data-o]').forEach(b => (b.disabled = true)); qEl.querySelector('.why').hidden = false; }
  };
}

loadLibrary();
window.__app = { get P() { return P; }, get idx() { return idx; }, input, setStep, LOG, get mic() { return mic; }, get TM() { return TM; } }; // for testing / live debugging
