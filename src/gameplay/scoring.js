/**
 * Stato e regole di punteggio. Puro: nessun DOM, nessun audio.
 * Tutti i valori vengono dalla config (assets/data/gameplay_config.json).
 */

/**
 * Restituisce il giudizio per uno scarto temporale, o null se fuori finestra.
 * @param {number} delta secondi (tempo pressione - tempo nota)
 * @param {{id:string, window:number}[]} judgements ordinati dalla finestra più stretta
 */
export function judge(delta, judgements) {
  const d = Math.abs(delta);
  for (const j of judgements) if (d <= j.window) return j;
  return null;
}

/** Moltiplicatore da combo. */
export function comboMultiplier(combo, cfg) {
  return Math.min(cfg.combo.max_multiplier, 1 + Math.floor(combo / cfg.combo.notes_per_multiplier));
}

/** Numero di stelle (1..5) da accuratezza 0..1. */
export function starsFor(accuracy, thresholds) {
  let s = 1;
  for (const t of thresholds) if (accuracy >= t) s++;
  return s;
}

const clamp01 = (v) => Math.max(0, Math.min(1, v));

/**
 * Crea lo stato di punteggio di una partita.
 * @param {object} cfg config di gameplay
 */
export function createScore(cfg) {
  return {
    score: 0,
    combo: 0,
    maxCombo: 0,
    energy: cfg.energy.start,
    overdrive: 0,
    overdriveActive: false,
    counts: { perfect: 0, great: 0, good: 0, miss: 0 },
    accuracyPoints: 0,
    judged: 0,
  };
}

/** Moltiplicatore totale corrente (combo × overdrive). */
export function totalMultiplier(state, cfg) {
  return comboMultiplier(state.combo, cfg) * (state.overdriveActive ? cfg.overdrive.multiplier : 1);
}

/**
 * Registra una nota colpita.
 * @returns {number} punti guadagnati
 */
export function registerHit(state, judgement, cfg) {
  state.combo++;
  state.maxCombo = Math.max(state.maxCombo, state.combo);
  const pts = judgement.points * totalMultiplier(state, cfg);
  state.score += pts;
  state.counts[judgement.id]++;
  state.energy = clamp01(state.energy + judgement.energy);
  if (!state.overdriveActive) state.overdrive = clamp01(state.overdrive + judgement.overdrive);
  state.accuracyPoints += judgement.points / cfg.judgements[0].points;
  state.judged++;
  return pts;
}

/** Registra una nota mancata. */
export function registerMiss(state, cfg) {
  state.combo = 0;
  state.counts.miss++;
  state.energy = clamp01(state.energy + cfg.miss.energy);
  state.judged++;
}

/** Punti per il tempo `dt` di nota tenuta. */
export function registerSustain(state, dt, cfg) {
  const pts = cfg.sustain.points_per_second * dt * totalMultiplier(state, cfg);
  state.score += pts;
  return pts;
}

/** Prova ad attivare l'overdrive. @returns {boolean} */
export function activateOverdrive(state, cfg) {
  if (state.overdriveActive || state.overdrive < cfg.overdrive.min_to_activate) return false;
  state.overdriveActive = true;
  return true;
}

/** Avanza il consumo dell'overdrive di `dt` secondi. */
export function tickOverdrive(state, dt, cfg) {
  if (!state.overdriveActive) return;
  state.overdrive = Math.max(0, state.overdrive - cfg.overdrive.drain_per_second * dt);
  if (state.overdrive === 0) state.overdriveActive = false;
}

/** Accuratezza 0..1. */
export function accuracy(state) {
  return state.judged ? state.accuracyPoints / state.judged : 0;
}
