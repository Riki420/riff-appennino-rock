/**
 * Generazione dello spartito (note su corsie) a partire dagli onset di un brano.
 * Modulo puro e deterministico: stesso input, stesse note.
 */

/**
 * @typedef {{t:number, strength:number, profile:number[], grid?:number}} Onset
 * @typedef {{t:number, lane:number, len:number, hit?:boolean, missed?:boolean}} Note
 * @typedef {{id:string, lanes:number, density:number, min_gap:number,
 *            chord_percentile:number, sustain_min_gap:number}} Difficulty
 */

/** Centroide del profilo di bande, normalizzato 0..1 (0 = grave, 1 = acuto). */
export function centroid(profile) {
  let s = 0, w = 0;
  for (let i = 0; i < profile.length; i++) { s += profile[i] * i; w += profile[i]; }
  return w > 0 ? s / w / (profile.length - 1) : 0.5;
}

/** Hash deterministico 0..1 da un numero. */
export function hash01(x) {
  const s = Math.sin(x * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/** Valore del percentile p (0..1) di un array numerico. */
export function percentile(values, p) {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))];
}

/**
 * Forza "musicale" di un onset: la forza acustica pesata dalla posizione
 * sul battito (sul battito vale di più, fuori griglia di meno).
 * @param {Onset} o
 * @param {Record<string, number>} [gridBonus] da config `grid_bonus`
 */
export function weight(o, gridBonus) {
  return o.strength * (gridBonus?.[String(o.grid ?? 0)] ?? 1);
}

/**
 * Seleziona gli onset da usare: i più forti (frazione `density`), poi
 * scarta quelli troppo vicini (`min_gap`) privilegiando i più forti.
 * @param {Onset[]} onsets
 * @param {Difficulty} diff
 * @param {Record<string, number>} [gridBonus]
 * @returns {Onset[]} in ordine di tempo
 */
export function selectOnsets(onsets, diff, gridBonus) {
  if (onsets.length === 0) return [];
  const cutoff = percentile(onsets.map((o) => weight(o, gridBonus)), 1 - diff.density);
  const strong = onsets.filter((o) => weight(o, gridBonus) >= cutoff)
    .sort((a, b) => weight(b, gridBonus) - weight(a, gridBonus) || a.t - b.t);
  const taken = [];
  const times = []; // ordinati
  for (const o of strong) {
    // ricerca binaria del vicino più prossimo
    let lo = 0, hi = times.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (times[m] < o.t) lo = m + 1; else hi = m; }
    const near = Math.min(
      lo < times.length ? Math.abs(times[lo] - o.t) : Infinity,
      lo > 0 ? Math.abs(times[lo - 1] - o.t) : Infinity,
    );
    if (near < diff.min_gap) continue;
    times.splice(lo, 0, o.t);
    taken.push(o);
  }
  return taken.sort((a, b) => a.t - b.t);
}

/**
 * Assegna le corsie: il "colore" del suono (centroide) viene convertito
 * in rango percentile, così le note si distribuiscono su tutte le corsie
 * e seguono grossomodo l'altezza del suono.
 * @param {Onset[]} picked
 * @param {number} lanes
 * @returns {number[]}
 */
export function assignLanes(picked, lanes) {
  const c = picked.map((o) => centroid(o.profile));
  const order = c.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
  const rank = new Array(c.length);
  order.forEach(([, i], r) => { rank[i] = c.length > 1 ? r / (c.length - 1) : 0.5; });
  const result = [];
  let prev = -1;
  for (let i = 0; i < picked.length; i++) {
    let lane = Math.min(lanes - 1, Math.floor(rank[i] * lanes));
    // evita lunghe ripetizioni sulla stessa corsia nelle sequenze rapide
    if (lane === prev && i > 0 && picked[i].t - picked[i - 1].t < 0.3 && hash01(picked[i].t) < 0.45) {
      lane = (lane + (hash01(picked[i].t * 7) < 0.5 ? -1 : 1) + lanes) % lanes;
    }
    result.push(lane);
    prev = lane;
  }
  return result;
}

/**
 * Durata di una nota tenuta (0 se nota singola), dall'inviluppo di energia.
 * @param {number} t tempo dell'onset
 * @param {number} gap tempo fino alla nota successiva
 * @param {{step:number, values:number[]}} env
 * @param {number} minGap gap minimo per avere una nota tenuta
 */
export function sustainLength(t, gap, env, minGap) {
  if (gap < minGap || !env || env.values.length === 0) return 0;
  const idx = (x) => Math.min(env.values.length - 1, Math.max(0, Math.round(x / env.step)));
  const start = env.values[idx(t + 0.05)];
  if (start < 0.15) return 0;
  const limit = t + gap - 0.18;
  let end = t;
  for (let x = t + 0.05; x < limit; x += env.step) {
    if (env.values[idx(x)] < start * 0.55) break;
    end = x;
  }
  const len = end - t;
  return len >= 0.35 ? Math.round(len * 100) / 100 : 0;
}

/**
 * Genera lo spartito completo.
 * @param {{onsets:Onset[], env:{step:number,values:number[]}}} analysis
 * @param {Difficulty} diff
 * @param {Record<string, number>} [gridBonus] da config `grid_bonus`
 * @returns {Note[]} ordinate per tempo
 */
export function generateChart(analysis, diff, gridBonus) {
  const picked = selectOnsets(analysis.onsets, diff, gridBonus);
  const lanes = assignLanes(picked, diff.lanes);
  const chordCut = diff.chord_percentile <= 1 ? percentile(picked.map((o) => weight(o, gridBonus)), diff.chord_percentile) : Infinity;
  const notes = [];
  for (let i = 0; i < picked.length; i++) {
    const o = picked[i];
    const gap = i + 1 < picked.length ? picked[i + 1].t - o.t : 2;
    const len = sustainLength(o.t, gap, analysis.env, diff.sustain_min_gap);
    const t = Math.round(o.t * 10000) / 10000;
    notes.push({ t, lane: lanes[i], len });
    if (weight(o, gridBonus) >= chordCut && diff.lanes >= 4) {
      const shift = hash01(o.t * 3) < 0.5 ? 2 : 1;
      const second = (lanes[i] + shift) % diff.lanes;
      notes.push({ t, lane: second, len });
    }
  }
  return notes.sort((a, b) => a.t - b.t || a.lane - b.lane);
}
