// A piece's cover: its opening drawn like a music-box disc. Angle is time (clockwise from the top), distance from
// the centre is pitch, and every note is one arc, so each piece gets a shape of its own. The colour is its key.
const SPAN = 32, Q = 24; // quarter notes on the disc; ticks per quarter
const HUE = { '-6': 240, '-5': 262, '-4': 285, '-3': 305, '-2': 340, '-1': 5, 0: 28, 1: 52, 2: 85, 3: 140, 4: 165, 5: 190, 6: 215 }; // by the tonic's place on the circle of fifths

// "<tonic>,<1 if minor>,<notes>": six characters a note (start, length, pitch and hand), small enough to ship for the whole library
export function coverOf(steps, fifths = 0) {
  // major or its relative minor? the last bar's bass tells, and if that is neither tonic, the notes that belong to only one of them
  const pc = d => (((fifths * 7 + d) % 12) + 12) % 12, keys = ss => ss.flatMap(s => s.notes.map(n => n.midi)), count = d => keys(steps).filter(m => m % 12 === pc(d)).length;
  const bass = Math.min(...keys(steps.filter(s => s.measure === steps[steps.length - 1].measure))) % 12, minor = bass === pc(9) || (bass !== pc(0) && count(9) + count(8) > count(7));
  let tonic = fifths + (minor ? 3 : 0); if (tonic > 6) tonic -= 12; if (tonic < -6) tonic += 12;
  const two = v => Math.max(0, Math.min(1295, Math.round(v))).toString(36).padStart(2, '0'); let notes = '';
  steps.forEach((s, i) => {
    if (s.q >= SPAN) return;
    const a = steps[i + 1] ? s : steps[i - 1] || s, b = steps[i + 1] || s, perMs = b.t > a.t ? (b.q - a.q) / (b.t - a.t) : 0.002; // lengths are in ms: back to quarters
    for (const n of s.notes) notes += two(s.q * Q) + two(Math.min(n.dur * perMs, SPAN - s.q) * Q) + two(n.midi * 2 + (n.hand === 'R'));
  });
  return `${tonic},${+minor},${notes}`;
}
export function coverColours(cover) {
  if (!cover) return { bg: 'oklch(0.42 0.015 265)', ring: 'oklch(0.46 0.015 265)' };
  const [tonic, minor] = cover.split(','), h = HUE[tonic];
  return +minor ? { bg: `oklch(0.27 0.075 ${h})`, ring: `oklch(0.32 0.085 ${h})`, R: `oklch(0.93 0.05 ${h + 60})`, L: `oklch(0.7 0.165 ${h + 15})` }
    : { bg: `oklch(0.48 0.145 ${h})`, ring: `oklch(0.53 0.15 ${h})`, R: `oklch(0.97 0.035 ${h + 60})`, L: `oklch(0.24 0.09 ${h})` };
}
// done: the part of the circle that is lit (how far you got); disc: only the disc, on a transparent ground
export function drawCover(cv, cover, { size = 200, done = 1, disc = false, bold = 1 } = {}) {
  const c = coverColours(cover), g = cv.getContext('2d'), C = size / 2, TAU = Math.PI * 2; cv.width = cv.height = size * 2; g.scale(2, 2);
  const dot = (r, fill) => { g.fillStyle = fill; g.beginPath(); g.arc(C, C, r, 0, TAU); g.fill(); };
  if (!disc) { g.fillStyle = c.bg; g.fillRect(0, 0, size, size); }
  dot(size * 0.475, c.ring);
  const ns = (cover?.split(',')[2].match(/.{6}/g) || []).map(s => [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 36)));
  const keys = ns.map(n => n[2] >> 1), lo = Math.min(...keys), hi = Math.max(...keys), end = Math.max(...ns.map(n => n[0] + n[1]));
  const r0 = size * 0.12, step = (size * 0.445 - r0) / Math.max(20, hi - lo), w = Math.max(size * 0.0135, Math.min(size * 0.021, step * 1.35)) * bold, gap = 0.04;
  g.lineCap = 'round'; g.lineWidth = w;
  for (const [t, d, k] of ns) {
    const r = r0 + ((k >> 1) - lo) * step, full = TAU - gap * 2, a = gap + t / end * full - Math.PI / 2;
    g.strokeStyle = k & 1 ? c.R : c.L; g.globalAlpha = t / end <= done ? 1 : 0.25;
    g.beginPath(); g.arc(C, C, r, a, a + Math.max(0.001, d / end * full - w / r * 1.25)); g.stroke();
  }
  g.globalAlpha = 1; dot(size * 0.03, c.bg);
}
