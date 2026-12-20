/**
 * Analisi audio: trova gli "onset" (attacchi di nota/colpi) e il battito di una canzone.
 * Modulo puro: nessun accesso al DOM, usabile nel worker e nei test Node.
 * Design: design/gdd/rhythm-core.md (sezione Formulas)
 */

/** Bande di frequenza (Hz) usate per il profilo timbrico di ogni onset. */
export const BANDS = [
  [20, 150],
  [150, 400],
  [400, 1200],
  [1200, 3500],
  [3500, 12000],
];

/** Parametri di analisi predefiniti (sovrascritti da `analysis` nella config). */
export const DEFAULT_ANALYSIS = {
  threshold_mul: 1.25,
  window_seconds: 0.4,
  min_spacing: 0.07,
  refine_window: 0.03,
  tempo_center_bpm: 120,
  min_bpm: 60,
  max_bpm: 200,
  beat_tightness: 300,
  beat_snap_window: 0.035,
};

/**
 * FFT radix-2 in-place.
 * @param {Float32Array} re parte reale (lunghezza potenza di 2)
 * @param {Float32Array} im parte immaginaria
 */
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

/**
 * Calcola flusso spettrale per banda ed energia per frame.
 * Il frame f copre i campioni [f*hop, f*hop + frameSize): il suo tempo
 * "rappresentativo" è il centro, cioè f*hop + frameOffset.
 * @param {Float32Array} samples audio mono
 * @param {number} sampleRate
 * @param {{frameSize?:number, hopSeconds?:number}} [opts]
 */
export function computeFeatures(samples, sampleRate, opts = {}) {
  const frameSize = opts.frameSize ?? 1024;
  const hop = opts.hopSeconds ?? 0.01;
  const hopSamples = Math.max(1, Math.round(hop * sampleRate));
  const frames = Math.max(0, Math.floor((samples.length - frameSize) / hopSamples) + 1);
  const window = new Float32Array(frameSize);
  for (let i = 0; i < frameSize; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (frameSize - 1));

  const binHz = sampleRate / frameSize;
  const bandBins = BANDS.map(([lo, hi]) => [
    Math.max(1, Math.floor(lo / binHz)),
    Math.min(frameSize / 2 - 1, Math.ceil(hi / binHz)),
  ]);

  const re = new Float32Array(frameSize);
  const im = new Float32Array(frameSize);
  const prev = new Float32Array(frameSize / 2);
  const cur = new Float32Array(frameSize / 2);
  const bandFlux = BANDS.map(() => new Float32Array(frames));
  const flux = new Float32Array(frames);
  const energy = new Float32Array(frames);

  for (let f = 0; f < frames; f++) {
    const off = f * hopSamples;
    let e = 0;
    for (let i = 0; i < frameSize; i++) {
      const s = samples[off + i];
      e += s * s;
      re[i] = s * window[i];
      im[i] = 0;
    }
    energy[f] = Math.sqrt(e / frameSize);
    fft(re, im);
    for (let k = 0; k < frameSize / 2; k++) {
      cur[k] = Math.log1p(100 * Math.hypot(re[k], im[k]));
    }
    let total = 0;
    for (let b = 0; b < BANDS.length; b++) {
      const [lo, hi] = bandBins[b];
      let sum = 0;
      for (let k = lo; k <= hi; k++) {
        const d = cur[k] - prev[k];
        if (d > 0) sum += d;
      }
      const v = f === 0 ? 0 : sum / Math.sqrt(hi - lo + 1);
      bandFlux[b][f] = v;
      total += v;
    }
    flux[f] = total;
    prev.set(cur);
  }
  return {
    hop: hopSamples / sampleRate,
    frameOffset: frameSize / 2 / sampleRate,
    bandFlux, flux, energy,
  };
}

/**
 * Trova i picchi del flusso con soglia adattiva.
 * @param {ReturnType<typeof computeFeatures>} feat
 * @param {Partial<typeof DEFAULT_ANALYSIS>} [opts]
 * @returns {{t:number, strength:number, profile:number[]}[]}
 */
export function pickOnsets(feat, opts = {}) {
  const o = { ...DEFAULT_ANALYSIS, ...opts };
  const { hop, flux, bandFlux, energy } = feat;
  const frameOffset = feat.frameOffset ?? 0;
  const w = Math.max(1, Math.round(o.window_seconds / hop));
  const minSpacing = Math.max(1, Math.round(o.min_spacing / hop));
  const n = flux.length;
  if (n === 0) return [];

  let maxEnergy = 0;
  for (let i = 0; i < n; i++) if (energy[i] > maxEnergy) maxEnergy = energy[i];
  const silence = maxEnergy * 0.04;
  const sorted = Float32Array.from(flux).sort();
  const floor = sorted[Math.floor(sorted.length * 0.5)] * 0.5;

  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + flux[i];

  const onsets = [];
  let last = -Infinity;
  for (let i = 1; i < n - 1; i++) {
    const v = flux[i];
    if (v <= flux[i - 1] || v < flux[i + 1]) continue;
    const a = Math.max(0, i - w), b = Math.min(n, i + w + 1);
    const mean = (prefix[b] - prefix[a]) / (b - a);
    if (v < mean * o.threshold_mul + floor) continue;
    if (energy[i] < silence && energy[Math.min(n - 1, i + 3)] < silence) continue;
    let isMax = true;
    for (let j = Math.max(0, i - minSpacing); j <= Math.min(n - 1, i + minSpacing); j++) {
      if (flux[j] > v) { isMax = false; break; }
    }
    if (!isMax || i - last < minSpacing) continue;
    last = i;
    // interpolazione parabolica del picco: precisione sotto il frame
    const den = flux[i - 1] - 2 * v + flux[i + 1];
    const frac = den !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (flux[i - 1] - flux[i + 1])) / den)) : 0;
    onsets.push({
      t: (i + frac) * hop + frameOffset,
      strength: v / (mean + 1e-9),
      profile: bandFlux.map((bf) => bf[i]),
    });
  }
  return onsets;
}

/**
 * Rifinisce il tempo di un onset sul segnale grezzo (risoluzione ~1 ms):
 * cerca, attorno a `t`, il punto in cui l'energia sale più rapidamente.
 * @param {Float32Array} samples
 * @param {number} sampleRate
 * @param {number} t stima iniziale (s)
 * @param {number} radius raggio di ricerca (s)
 * @returns {number} tempo rifinito (s)
 */
export function refineOnset(samples, sampleRate, t, radius) {
  const block = Math.max(1, Math.round(sampleRate * 0.001)); // blocchi da 1 ms
  const start = Math.max(0, Math.round((t - radius) * sampleRate) - 4 * block);
  const end = Math.min(samples.length, Math.round((t + radius) * sampleRate) + 4 * block);
  const nb = Math.floor((end - start) / block);
  if (nb < 8) return t;
  const e = new Float64Array(nb);
  for (let k = 0; k < nb; k++) {
    let s = 0;
    const o = start + k * block;
    for (let i = 0; i < block; i++) { const x = samples[o + i]; s += x * x; }
    e[k] = s;
  }
  // salita = log(energia dei 3 ms dopo) - log(energia dei 3 ms prima)
  let best = -Infinity, bestK = -1;
  for (let k = 3; k < nb - 3; k++) {
    const after = e[k] + e[k + 1] + e[k + 2] + 1e-10;
    const before = e[k - 1] + e[k - 2] + e[k - 3] + 1e-10;
    const rise = Math.log(after / before);
    const tk = (start + k * block) / sampleRate;
    if (Math.abs(tk - t) > radius) continue;
    if (rise > best) { best = rise; bestK = k; }
  }
  // accetta solo una salita netta (almeno ~3 dB), altrimenti tieni la stima spettrale
  if (bestK < 0 || best < Math.log(2)) return t;
  return (start + bestK * block) / sampleRate;
}

/**
 * Stima il tempo (periodo del battito) dall'autocorrelazione del flusso.
 * @param {Float32Array} odf funzione di onset normalizzata
 * @param {number} hop durata frame (s)
 * @param {Partial<typeof DEFAULT_ANALYSIS>} [opts]
 * @returns {number} periodo in frame (0 se non stimabile)
 */
export function estimatePeriod(odf, hop, opts = {}) {
  const o = { ...DEFAULT_ANALYSIS, ...opts };
  const minLag = Math.max(2, Math.floor(60 / o.max_bpm / hop));
  const maxLag = Math.ceil(60 / o.min_bpm / hop);
  const center = 60 / o.tempo_center_bpm;
  let best = 0, bestLag = 0;
  for (let lag = minLag; lag <= maxLag && lag < odf.length; lag++) {
    let s = 0;
    for (let i = 0; i + lag < odf.length; i++) s += odf[i] * odf[i + lag];
    s /= odf.length - lag;
    const oct = Math.log2((lag * hop) / center);
    const score = s * Math.exp(-0.5 * oct * oct);
    if (score > best) { best = score; bestLag = lag; }
  }
  return bestLag;
}

/**
 * Tracciamento del battito con programmazione dinamica (segue anche
 * le piccole variazioni di tempo delle registrazioni dal vivo).
 * @param {ReturnType<typeof computeFeatures>} feat
 * @param {Partial<typeof DEFAULT_ANALYSIS>} [opts]
 * @returns {{bpm:number, beats:number[]}}
 */
export function trackBeats(feat, opts = {}) {
  const o = { ...DEFAULT_ANALYSIS, ...opts };
  const { flux, hop } = feat;
  const n = flux.length;
  if (n < 100) return { bpm: 0, beats: [] };
  // ODF: flusso meno media locale, positivo, normalizzato
  const odf = new Float32Array(n);
  const w = Math.round(1 / hop);
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + flux[i];
  let sq = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - w), b = Math.min(n, i + w + 1);
    odf[i] = Math.max(0, flux[i] - (prefix[b] - prefix[a]) / (b - a));
    sq += odf[i] * odf[i];
  }
  const std = Math.sqrt(sq / n) || 1;
  for (let i = 0; i < n; i++) odf[i] /= std;

  const P = estimatePeriod(odf, hop, o);
  if (!P) return { bpm: 0, beats: [] };

  const score = new Float32Array(n);
  const back = new Int32Array(n).fill(-1);
  const lo = Math.round(P / 2), hi = Math.round(P * 2);
  for (let t = 0; t < n; t++) {
    let best = -Infinity, arg = -1;
    for (let tau = t - hi; tau <= t - lo; tau++) {
      if (tau < 0) continue;
      const lr = Math.log((t - tau) / P);
      const v = score[tau] - o.beat_tightness * lr * lr * 0.01;
      if (v > best) { best = v; arg = tau; }
    }
    score[t] = odf[t] + (arg >= 0 ? Math.max(0, best) : 0);
    back[t] = arg >= 0 && best > 0 ? arg : -1;
  }
  let t = n - 1, bestEnd = -Infinity;
  for (let i = Math.max(0, n - P); i < n; i++) if (score[i] > bestEnd) { bestEnd = score[i]; t = i; }
  const frames = [];
  while (t >= 0) { frames.push(t); t = back[t]; }
  frames.reverse();
  const off = feat.frameOffset ?? 0;
  return { bpm: 60 / (P * hop), beats: frames.map((f) => f * hop + off) };
}

/**
 * Inviluppo di energia sotto-campionato (per riconoscere le note tenute).
 * @param {Float32Array} energy energia per frame
 * @param {number} hop durata frame (s)
 * @param {number} [step=0.05] durata di ogni campione dell'inviluppo (s)
 * @returns {{step:number, values:number[]}}
 */
export function envelope(energy, hop, step = 0.05) {
  const per = Math.max(1, Math.round(step / hop));
  const values = [];
  let max = 1e-9;
  for (let i = 0; i < energy.length; i += per) {
    let s = 0, c = 0;
    for (let j = i; j < Math.min(energy.length, i + per); j++) { s += energy[j]; c++; }
    const v = s / c;
    values.push(v);
    if (v > max) max = v;
  }
  return { step: per * hop, values: values.map((v) => v / max) };
}

/**
 * Per ogni onset calcola la posizione rispetto al battito:
 * 1 = sul battito, 2 = sull'ottavo, 4 = sul sedicesimo, 0 = fuori griglia.
 * Allinea anche i battiti all'onset vicino più forte (più precisi delle stime a 10 ms).
 * @param {{t:number}[]} onsets ordinati per tempo (vengono modificati: campo `grid`)
 * @param {number[]} beats
 * @param {number} snap finestra di tolleranza (s)
 */
export function alignToBeats(onsets, beats, snap) {
  if (beats.length < 2) return beats;
  const aligned = beats.slice();
  let k = 0;
  for (const o of onsets) {
    while (k < beats.length - 2 && beats[k + 1] <= o.t) k++;
    const b0 = beats[k], b1 = beats[k + 1];
    const len = b1 - b0;
    o.grid = 0;
    if (o.t < b0 - snap || o.t > b1 + snap) continue;
    for (const div of [1, 2, 4]) {
      const pos = ((o.t - b0) / len) * div;
      const near = Math.round(pos);
      // i divisori sono provati dal più grosso: un onset sul battito vale 1, non 2 o 4
      if (Math.abs(pos - near) * (len / div) <= snap) { o.grid = div; break; }
    }
  }
  // sposta ogni battito sull'onset più vicino entro la tolleranza
  let j = 0;
  for (let i = 0; i < aligned.length; i++) {
    while (j < onsets.length - 1 && onsets[j + 1].t <= aligned[i]) j++;
    let bestD = snap, bestT = aligned[i];
    for (const c of [onsets[j], onsets[j + 1]]) {
      if (c && Math.abs(c.t - aligned[i]) < bestD) { bestD = Math.abs(c.t - aligned[i]); bestT = c.t; }
    }
    aligned[i] = bestT;
  }
  return aligned;
}

/**
 * Analisi completa di un brano.
 * @param {Float32Array} samples mono
 * @param {number} sampleRate
 * @param {Partial<typeof DEFAULT_ANALYSIS>} [opts] parametri (dalla config)
 * @returns {{duration:number, bpm:number, beats:number[],
 *   onsets:{t:number,strength:number,profile:number[],grid:number}[], env:{step:number,values:number[]}}}
 */
export function analyzeSong(samples, sampleRate, opts = {}) {
  const o = { ...DEFAULT_ANALYSIS, ...opts };
  const feat = computeFeatures(samples, sampleRate);
  const onsets = pickOnsets(feat, o);
  for (const on of onsets) on.t = refineOnset(samples, sampleRate, on.t, o.refine_window);
  onsets.sort((a, b) => a.t - b.t);
  const { bpm, beats } = trackBeats(feat, o);
  const aligned = alignToBeats(onsets, beats, o.beat_snap_window);
  for (const on of onsets) on.grid ??= 0;
  return {
    duration: samples.length / sampleRate,
    bpm,
    beats: aligned,
    onsets,
    env: envelope(feat.energy, feat.hop),
  };
}
