// Polyphonic, score-informed note detection for an acoustic piano heard through a microphone.
// Pure module (no DOM / WebAudio) so it runs the same in the browser and in node tests.
//
// Idea: we always know which notes the player should play next. Instead of blind transcription,
// every frame we measure a "salience" for each piano key (weighted sum of the spectrum at that
// key's harmonics), and report a key as struck when its salience jumps (an onset) and it stands
// out from its semitone neighbours. The wait-mode judge then only has to check that every
// expected key had an onset within a short window.

export const LOW = 21, HIGH = 108; // A0..C8

export class Spectrum {
  constructor(n) {
    this.n = n; this.re = new Float32Array(n); this.im = new Float32Array(n); this.mag = new Float32Array(n / 2);
    this.win = new Float32Array(n); for (let i = 0; i < n; i++) this.win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1));
    this.rev = new Uint32Array(n); const bits = Math.log2(n);
    for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); this.rev[i] = r; }
    this.cos = new Float32Array(n / 2); this.sin = new Float32Array(n / 2);
    for (let i = 0; i < n / 2; i++) { this.cos[i] = Math.cos(-2 * Math.PI * i / n); this.sin[i] = Math.sin(-2 * Math.PI * i / n); }
  }
  // timeData: the most recent n samples. Returns magnitude spectrum (n/2 bins).
  compute(timeData) {
    const { n, re, im, rev, win } = this, off = timeData.length - n;
    for (let i = 0; i < n; i++) { re[rev[i]] = timeData[off + i] * win[i]; im[rev[i]] = 0; }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let s = 0; s < n; s += size) for (let k = 0; k < half; k++) {
        const c = this.cos[k * step], si = this.sin[k * step], a = s + k, b = a + half;
        const tr = re[b] * c - im[b] * si, ti = re[b] * si + im[b] * c;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
    for (let i = 0; i < n / 2; i++) this.mag[i] = Math.hypot(re[i], im[i]);
    return this.mag;
  }
}

export const midiHz = m => 440 * 2 ** ((m - 69) / 12);

// For each key: the bin ranges of its first harmonics (with a little string inharmonicity).
export class Salience {
  constructor(sr, n, { harmonics = 16, maxHz = 5500, inharm = 0.0002 } = {}) {
    const binHz = sr / n; this.keys = [];
    for (let m = LOW; m <= HIGH; m++) {
      const f0 = midiHz(m), parts = [];
      for (let h = 1; h <= harmonics; h++) {
        const f = h * f0 * Math.sqrt(1 + inharm * h * h);
        if (f > maxHz || f > sr / 2 - 2 * binHz) break;
        const tol = f * (2 ** ((20 + 2 * h) / 1200) - 1); // ±(20+2h) cents, at least one bin
        // partials narrower than a semitone in FFT bins can't tell neighbouring keys apart: weight them down
        const resolvable = Math.min(1, (f * 0.0595 / binHz) / 3);
        parts.push({ lo: Math.max(1, Math.floor((f - Math.max(tol, binHz)) / binHz)), hi: Math.ceil((f + Math.max(tol, binHz)) / binHz), w: resolvable / h ** 0.5, h, apart: resolvable >= 0.8 });
      }
      this.keys.push(parts);
    }
    this.out = new Float32Array(128);
  }
  compute(mag) {
    const out = this.out;
    for (let k = 0; k < this.keys.length; k++) out[LOW + k] = this.sum(this.keys[k], mag);
    return out;
  }
  sum(parts, mag) { let s = 0; for (const p of parts) { let mx = 0; for (let b = p.lo; b <= p.hi; b++) if (mag[b] > mx) mx = mag[b]; s += p.w * mx; } return s; }
  // partials of key m that don't coincide with any partial of the keys in `others`
  exclusive(m, others) {
    const theirs = others.flatMap(o => this.keys[o - LOW] || []);
    return (this.keys[m - LOW] || []).filter(p => !theirs.some(q => p.lo <= q.hi && q.lo <= p.hi));
  }
}

// Turns a stream of time-domain frames into per-key onsets.
// A key is "struck" when it becomes a spectral peak (louder than both semitone neighbours and
// clearly above the noise floor) — or, if it already was one, when it jumps again together with
// a broadband attack (a repeated note).
export class Detector {
  // targetRangeDb: an expected key must be within this many dB of the loudest key to count
  constructor(sr, { n = 8192, riseDb = 6, aboveFloorDb = 14, neighbourDb = 1, historyFrames = 4, refractoryMs = 90, attackRatio = 2.2, targetRangeDb = 18, tonalDb = 9 } = {}) {
    Object.assign(this, { sr, n, riseDb, aboveFloorDb, neighbourDb, historyFrames, refractoryMs, attackRatio, targetRangeDb, tonalDb });
    this.pending = new Set(); this.strikeT = -1e9;
    this.spec = new Spectrum(n); this.sal = new Salience(sr, n);
    this.hist = Array.from({ length: 128 }, () => new Float32Array(historyFrames).fill(-200));
    this.hi = 0; this.last = new Float64Array(128).fill(-1e9); this.db = new Float32Array(128); this.floor = null;
    this.rise = new Float32Array(128); this.peakT = new Float64Array(128).fill(-1e9);
    this.armed = new Uint8Array(128).fill(1); // one onset per attack: re-armed once the rise is over
    this.fresh = new Float32Array(n / 2); this.heardT = this.bumpT = -1e9;
    this.eHist = []; // short-time energy of recent hops, for broadband attack detection
    this.targets = new Set(); this.magHist = []; // the last few spectra
    this.onDb = new Float32Array(128).fill(-200); this.dipDb = new Float32Array(128).fill(-200); // level at a key's last onset, and its lowest since
  }
  // how many of these partials (by default key m's first 8) rose more than 3 dB over the last few frames
  partialsUp(m, mag, parts = (this.sal.keys[m - LOW] || []).slice(0, 8)) {
    const peak = (p, g) => { let mx = 0; for (let b = p.lo; b <= p.hi; b++) if (g[b] > mx) mx = g[b]; return mx; };
    return parts.filter(p => this.magHist.length && peak(p, mag) > 1.41 * Math.min(...this.magHist.map(g => peak(p, g)))).length;
  }
  // Score-informed: keys the player should strike next get a more lenient re-strike threshold,
  // because they are often already ringing as an overtone of a lower note.
  // For each target, its semitone neighbours are judged only on partials the other targets can't
  // explain (D3+F4 together light up B♭3 as a "missing fundamental"; that must not mask A3).
  // `prev`: keys of the step just played. Right after it, a target a fourth/fifth/octave away from them may be
  // nothing but their overtones (A4's 2nd harmonic is D4's 3rd), so for a moment such a target must also
  // sound on its own partials — the ones those notes can't produce.
  // `parts`: for each target, the partials that can tell whether its sound is new (see isNew):
  //   mine/nb  its own and its semitone neighbours', only where the FFT can tell the two apart (low keys: the upper ones)
  //   co/rest  those no other target shares, and the others
  //   solo     those neither the other targets nor the notes just played share
  //   under    what only a lower note just played has: if that jumps, the lower note was struck again, not this one
  setTargets(midis, prev = []) {
    const key = midis.join(',') + '|' + prev.join(','); if (key === this.targetKey) return; this.targetKey = key;
    this.targets = new Set(midis); this.parts = new Map(); this.ownIdx = new Map(); this.ownHist = new Map(); this.targetsT = null;
    for (const m of this.targets) {
      const others = [...this.targets].filter(o => o !== m);
      const apart = p => p.apart, all = this.sal.keys[m - LOW] || [], co = this.sal.exclusive(m, others).filter(apart).slice(0, 8);
      this.parts.set(m, {
        mine: all.filter(apart), nb: [m - 1, m + 1].filter(n => n >= LOW && n <= HIGH && !this.targets.has(n)).map(n => this.sal.exclusive(n, others).filter(apart)),
        co: others.length && co.length >= 3 ? co : null, rest: all.filter(p => !co.includes(p)),
        solo: others.length || prev.some(p => p !== m) ? this.sal.exclusive(m, [...others, ...prev.filter(p => p !== m)]).filter(apart).slice(0, 8) : [],
        above: prev.some(p => LINKED.includes(p - m)),
        under: prev.filter(p => LINKED.includes(m - p) && !this.targets.has(p)).map(p => this.sal.exclusive(p, midis).filter(x => x.w > 0.05).slice(0, 8)).filter(ps => ps.length >= 3),
      });
      const rel = prev.filter(p => RELATED.includes(Math.abs(m - p)) && !this.targets.has(p));
      if (!rel.length) continue;
      const mine = this.sal.keys[m - LOW] || [], excl = new Set(this.sal.exclusive(m, rel));
      const idx = mine.map((p, i) => (excl.has(p) && p.w > 0.05 ? i : -1)).filter(i => i >= 0);
      if (idx.length) { this.ownIdx.set(m, idx); this.ownHist.set(m, []); } // none left (an octave): the judge's strike check handles it
    }
  }
  partialsAt(k, idx, mag) { const ps = this.sal.keys[k - LOW]; return ps ? this.sal.sum(idx.filter(i => i < ps.length).map(i => ps[i]), mag) : 0; }
  // do these partials of key m beat the same partials of its semitone neighbours in the new sound?
  leads(m, ps, by) { const idx = ps.map(p => p.h - 1), f = this.fresh; return this.sal.sum(ps, f) > by * Math.max(this.partialsAt(m - 1, idx, f), this.partialsAt(m + 1, idx, f)); }
  // Was target m struck just now? Looks only at what the spectrum gained over the last 100 ms (`fresh`), where notes
  // still ringing drop out: that separates neighbouring low keys, which overlap in the spectrum itself, and shows
  // which of two notes an octave apart was played.
  isNew(m, mag, t) {
    const { mine, nb, co, solo, under } = this.parts.get(m), f = this.fresh, sum = (ps, g) => this.sal.sum(ps, g), gain = sum(mine, f), all = sum(mine, mag);
    const lead = Math.min(...nb.map(ps => gain / (sum(ps, f) + 1e-9))), share = ps => sum(ps, f) / (sum(ps, mag) + 1e-9);
    if (lead < 1.5 || under.some(ps => gain < 1.4 * sum(ps, f))) return false;
    if (co && (share(co) < 0.4 || !this.leads(m, co, 1.3))) return false;
    // the same key again while it still rings: only part of its sound is new, but far more than next to it, and on most partials
    if (this.rise[m] > 2 && gain > 0.3 * all && lead > 2.2 && this.partialsUp(m, mag) >= 4 && (!solo.length || this.leads(m, solo, 2))) return true;
    if (solo.length && (share(solo) < 0.4 || !this.leads(m, solo, solo.length < 2 ? 1 : gain > 0.45 * all && lead > 2 ? 1.2 : 1.5))) return false;
    // mostly new; or, right after a rise in loudness, a clear part of it
    return gain > 0.56 * all || (t - this.bumpT < 200 && ((gain > 0.35 * all && lead > 2.5) || (gain > 0.12 * all && solo.length >= 3 && share(solo) > 0.7)));
  }
  // How tonal key m sounds: its first partials' peaks against the spectrum just beside them, in dB.
  // A real string gives sharp peaks (15–30 dB); the noise burst of a key strike is flat (a few dB).
  tonality(m, mag) {
    let num = 0, den = 0;
    for (const p of (this.sal.keys[m - LOW] || []).slice(0, 6)) {
      if (p.w <= 0.05) continue;
      let pk = 0; for (let b = p.lo; b <= p.hi; b++) if (mag[b] > pk) pk = mag[b];
      const n = p.hi - p.lo + 1, w = Math.min(n, Math.max(1, Math.floor((midiHz(m) * this.n / this.sr - n) / 3))); // low keys: stay clear of the next partial
      let s = 0, c = 0;
      for (let b = p.lo - 2 * w; b < p.lo - w; b++) if (b > 0) { s += mag[b]; c++; }
      for (let b = p.hi + w + 1; b <= p.hi + 2 * w; b++) if (b < mag.length) { s += mag[b]; c++; }
      if (!c) continue;
      num += p.w * 20 * Math.log10((pk + 1e-9) / (s / c + 1e-9)); den += p.w;
    }
    return den ? num / den : 0;
  }
  // returns { onsets:[midi], db: Float32Array(128) (salience in dB), floor, rms, attack }
  process(timeData, t) {
    let e = 0; for (let i = timeData.length - this.n; i < timeData.length; i++) e += timeData[i] * timeData[i];
    const rms = Math.sqrt(e / this.n);
    let es = 0; for (let i = timeData.length - 1024; i < timeData.length; i++) es += timeData[i] * timeData[i];
    const prevE = this.eHist.length ? this.eHist.reduce((a, b) => a + b) / this.eHist.length : es;
    if (es > this.attackRatio * prevE + 1e-6) this.attackT = t;
    if (es > 1.3 * prevE + 1e-6) this.bumpT = t;
    const attack = t - (this.attackT ?? -1e9) < 160; // the spectrum lags the attack by a few hops
    this.eHist.push(es); if (this.eHist.length > 4) this.eHist.shift();
    this.attackNow = es > this.attackRatio * prevE + 1e-6;
    // key strikes: energy jumping against the hop just before (more sensitive than `attack`, so a quick
    // note over ringing ones still counts). Overtones building up inside the FFT window are not strikes.
    if (es > 1.6 * (this.eHist[this.eHist.length - 2] ?? es) + 1e-6) this.strikeT = t;
    if (this.targetsT == null) this.targetsT = t;
    const old = this.magHist[0], fresh = this.fresh;
    const mag = this.spec.compute(timeData), sal = this.sal.compute(mag), db = this.db;
    for (let m = LOW; m <= HIGH; m++) db[m] = 20 * Math.log10(sal[m] + 1e-9);
    if (old && this.targets.size) for (let b = 0; b < mag.length; b++) fresh[b] = Math.max(0, mag[b] - old[b]);
    // noise floor: 30th percentile of key saliences, tracked slowly
    const sorted = Array.from(db.subarray(LOW, HIGH + 1)).sort((a, b) => a - b), q = sorted[Math.floor(sorted.length * 0.3)];
    this.floor = this.floor == null ? q : this.floor + (q - this.floor) * (q < this.floor ? 0.5 : 0.08);
    const onsets = [], rise = this.rise, checked = []; // checked: confirmed-or-rejected candidates with their tonality (for debugging)
    for (let m = LOW; m <= HIGH; m++) { let mn = Infinity; for (const v of this.hist[m]) if (v < mn) mn = v; rise[m] = db[m] - mn; }
    let maxDb = -200; for (let m = LOW; m <= HIGH; m++) if (db[m] > maxDb) maxDb = db[m];
    for (let m = LOW; m <= HIGH; m++) {
      const tgt = this.targets.has(m), parts = this.parts?.get(m);
      const nb = tgt ? Math.max(-200, ...parts.nb.map(ps => 20 * Math.log10(this.sal.sum(ps, mag) + 1e-9)))
        : Math.max(m > LOW ? db[m - 1] : -200, m < HIGH ? db[m + 1] : -200);
      let ownOk = true, ownJump = false;
      if (tgt && this.ownIdx.has(m)) {
        // its own partials must stand out from the neighbours', or jump more than theirs: a neighbour's partial
        // can be lit by another ringing note (F4 lights B♭3's 3rd), but only a real strike makes A3's own ones
        // jump. Not in the first 200 ms: the accompaniment the app starts with the step jumps them too.
        const idx = this.ownIdx.get(m), own = this.partialsAt(m, idx, mag), nbOwn = Math.max(this.partialsAt(m - 1, idx, mag), this.partialsAt(m + 1, idx, mag));
        const h = this.ownHist.get(m), o = 20 * Math.log10(own + 1e-9), n = 20 * Math.log10(nbOwn + 1e-9);
        const up = o - Math.min(...h.map(x => x[0]));
        ownJump = h.length >= this.historyFrames && t - this.targetsT >= 200 && up - (n - Math.min(...h.map(x => x[1]))) > 6;
        // in fast passages the next note comes before that. Half of its own partials rising together is a strike too;
        // for the octave above a ringing bass (stride, waltz), whose partials barely beat the neighbours', three quarters
        if (idx.length >= 3 && t - this.targetsT >= 100) {
          const k = this.partialsUp(m, mag, idx.map(i => this.sal.keys[m - LOW][i])) / idx.length;
          if ((k >= 0.5 && up > 2.5 && o > n) || (k >= 0.75 && up > 4 && o > n - 2)) ownJump = true;
        }
        if (t - this.targetsT < 450) ownOk = own > 1.2 * nbOwn || ownJump;
        h.push([o, n]); if (h.length > this.historyFrames) h.shift();
      }
      const loud = db[m] > this.floor + this.aboveFloorDb + (m < 40 ? 4 : 0) && db[m] > maxDb - (tgt ? this.targetRangeDb : 22);
      const peak = ownOk && loud && (tgt ? 20 * Math.log10(this.sal.sum(parts.mine, mag) + 1e-9) : db[m]) > nb + this.neighbourDb;
      const newPeak = peak && t - this.peakT[m] > 250 && rise[m] > 3;
      if (peak) this.peakT[m] = t;
      if (tgt && old && loud && t - this.last[m] > 250 && this.isNew(m, mag, t) && this.tonality(m, mag) > this.tonalDb) {
        this.pending.delete(m); this.armed[m] = 0; onsets.push(m); this.last[m] = this.heardT = t; this.onDb[m] = this.dipDb[m] = db[m]; continue;
      }
      // confirm last frame's candidate: it must still be a tonal peak (a strike's noise burst is gone by then)
      if (this.pending.has(m)) {
        this.pending.delete(m);
        const ton = peak ? this.tonality(m, mag) : -99; checked.push([m, Math.round(ton)]);
        // a key still held since its last onset needs a new strike: it swells and fades as other strings beat
        // against it. A strike lifts most of the key's partials at once (4–8 of the first 8) and the whole key with
        // them; a swell lifts one to three, and the key as a whole hardly at all.
        const held = this.onDb[m] - this.dipDb[m] < 10;
        if (tgt) {
          const share = ps => this.sal.sum(ps, fresh) / (this.sal.sum(ps, mag) + 1e-9), was = ps => Math.min(...this.magHist.map(g => this.sal.sum(ps, g)));
          if (parts.co && share(parts.co) < 0.3 * share(parts.rest)) continue; // only what the rest of the chord explains
          if (parts.above && parts.solo.length >= 3 && !this.leads(m, parts.solo, 1.05)) { this.armed[m] = 1; continue; } // the higher note again
          if (parts.under.some(ps => { const now = this.sal.sum(ps, mag); return now > 1.19 * was(ps) && now > 0.32 * sal[m] && this.sal.sum(parts.mine, fresh) < 4 * this.sal.sum(ps, fresh); })) continue; // the lower note again
        }
        const again = !held || this.strikeT > this.last[m] || (rise[m] > 2 && this.partialsUp(m, mag) >= (t - this.bumpT < 200 ? 3 : 4));
        if (ton > this.tonalDb && again) { onsets.push(m); this.last[m] = t; this.onDb[m] = this.dipDb[m] = db[m]; } else this.armed[m] = 1;
        continue;
      }
      if (rise[m] < (tgt ? 1.5 : this.riseDb * 0.4) && !newPeak && !ownJump) { this.armed[m] = 1; continue; }
      const restrike = peak && (rise[m] > this.riseDb || (attack && rise[m] > 2.5) || (tgt && (rise[m] > 3 || (rise[m] > 2 && t - this.bumpT < 200 && this.partialsUp(m, mag) >= 5))) || ownJump);
      if (this.armed[m] && (newPeak || restrike) && t - this.last[m] > this.refractoryMs) { this.pending.add(m); this.armed[m] = 0; }
    }
    for (let m = LOW; m <= HIGH; m++) { this.hist[m][this.hi] = db[m]; if (db[m] < this.dipDb[m]) this.dipDb[m] = db[m]; }
    this.magHist.push(Float32Array.from(mag)); if (this.magHist.length > this.historyFrames) this.magHist.shift();
    this.hi = (this.hi + 1) % this.historyFrames;
    return { onsets, db, floor: this.floor, rms, attack, maxDb, checked, strikeT: Math.max(this.strikeT, this.heardT) };
  }
}

// Intervals at which a struck key's overtones light up another key.
const OVERTONE = [12, 19, 24, 28, 31, 34, 36];
// Is key m probably just an overtone of one of `sources` (louder or comparable)?
export function explainedBy(m, sources, db) {
  return sources.some(s => OVERTONE.includes(m - s) && db[s] > db[m] - 9);
}

const RELATED = [5, 7, 12, 17, 19, 24, 28, 31]; // fourth, fifth, octave and their compounds: shared overtones
const LINKED = [...new Set([...RELATED, ...OVERTONE])];
const OCTAVES = [12, 24, 36]; // an octave shares *all* its partials: only a fresh strike can tell

// Wait mode: accepts the step once every expected key had an onset within `windowMs`.
// Keys struck a little ahead (while the previous step was still being recognised) are kept and
// count for the next step, so fast passages don't get stuck.
export class WaitJudge {
  constructor({ windowMs = 400 } = {}) { this.windowMs = windowMs; this.target = []; this.hits = new Map(); this.octave = false; this.recent = []; this.lastUsed = -1e9; this.blockUntil = -1e9; this.acceptT = -1e9; this.lastNotes = []; }
  setTarget(midis, octaveOk = false, t = null) {
    this.target = [...midis]; this.hits.clear(); this.octave = octaveOk;
    if (t != null) for (const r of this.recent) {
      if (r.t > this.lastUsed + 80 && t - r.t <= this.windowMs) { const w = this.target.find(x => this.matches(r.m, x)); if (w !== undefined) this.hits.set(w, r.t); }
    }
  }
  matches(played, want) { return played === want || (this.octave && (played - want) % 12 === 0); }
  // onsets: keys struck now (from mic Detector or MIDI). Returns { accepted, wrong:[midi], hit:[midi] }.
  // blockMs: after accepting a step, ignore keys for this long, so one strike can't also complete the next step.
  // strikeT (mic only): time of the latest key strike heard. Shortly after a step, with no new strike since,
  // a key a fourth/fifth/octave away from the notes just played is their overtone building up
  // (A4's 2nd harmonic is D4's 3rd), not a new note — it doesn't count.
  feed(onsets, t, db = null, blockMs = 0, strikeT = null) {
    const hit = [], wrong = [];
    if (t < this.blockUntil) return { accepted: false, wrong, hit };
    const echo = m => strikeT != null && t - this.acceptT < 350 && strikeT <= this.acceptT + 15 && this.lastNotes.some(p => OCTAVES.includes(Math.abs(m - p)));
    for (const m of onsets) {
      if (echo(m)) continue;
      this.recent.push({ m, t });
      const tgt = this.target.find(w => this.matches(m, w));
      if (tgt !== undefined) { this.hits.set(tgt, t); hit.push(tgt); }
      else if (!db || !explainedBy(m, [...this.target, ...onsets.filter(o => o < m)], db)) wrong.push(m);
    }
    this.recent = this.recent.filter(r => t - r.t <= this.windowMs * 1.5);
    for (const [k, v] of this.hits) if (t - v > this.windowMs) this.hits.delete(k);
    const accepted = this.target.length > 0 && this.target.every(w => this.hits.has(w));
    if (accepted) { this.lastUsed = Math.max(...this.hits.values()); this.hits.clear(); this.blockUntil = t + blockMs; this.acceptT = t; this.lastNotes = [...this.target]; }
    return { accepted, wrong, hit };
  }
}
