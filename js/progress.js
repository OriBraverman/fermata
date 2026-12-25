// Practice memory: which bars give you trouble, and how long you practised each day. Pure module (works in node tests).

// One pass through bar m with `bad` slips. The old score halves each pass, so a bar drops off once you play it clean.
export function addPass(hard, m, bad) {
  const v = (hard[m] || 0) / 2 + bad, out = { ...hard };
  if (v >= 1) out[m] = v; else delete out[m];
  return out;
}
// Up to 3 spots to work on, worst first: [{a, b}] measure indices. Neighbouring bars make one spot, 4 bars at most.
export function hardSpots(hard) {
  const spots = [];
  for (const m of Object.keys(hard).map(Number).sort((x, y) => x - y)) {
    const l = spots[spots.length - 1];
    if (l && m === l.b + 1 && m - l.a < 4) { l.b = m; l.v += hard[m]; } else spots.push({ a: m, b: m, v: hard[m] });
  }
  return spots.sort((x, y) => y.v - x.v).slice(0, 3);
}

export const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// log: {day: seconds}. Minutes today and in the last 7 days, and days in a row (a minute or more; today may still be empty).
export function logStats(log, now = new Date()) {
  const day = i => log[dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i))] || 0;
  let week = 0, streak = 0; for (let i = 0; i < 7; i++) week += day(i);
  for (let i = day(0) >= 60 ? 0 : 1; day(i) >= 60; i++) streak++;
  return { today: Math.round(day(0) / 60), week: Math.round(week / 60), streak };
}
