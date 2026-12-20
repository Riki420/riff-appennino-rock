/**
 * Sessione di gioco: riproduzione audio, orologio sincronizzato, input
 * (tastiera e touch), giudizio delle note, note tenute, overdrive, fine partita.
 * Comunica con l'interfaccia solo tramite callback e con il renderer tramite eventi.
 * Design: design/gdd/rhythm-core.md
 */
import {
  createScore, judge, registerHit, registerMiss, registerSustain,
  activateOverdrive, tickOverdrive, totalMultiplier, comboMultiplier, accuracy, starsFor,
} from './scoring.js';

export class Game {
  /**
   * @param {object} o
   * @param {object} o.cfg config di gameplay
   * @param {object} [o.strings] testi UI (conteggio iniziale, frasi)
   * @param {AudioContext} o.audioCtx
   * @param {AudioBuffer} o.buffer audio decodificato
   * @param {{t:number,lane:number,len:number}[]} o.notes spartito
   * @param {{step:number,values:number[]}} o.env inviluppo energia
   * @param {number[]} [o.beats] tempi dei battiti
   * @param {object} o.diff difficoltà
   * @param {{title:string, artist:string}} o.song
   * @param {{speed:number, offset_ms:number, no_fail:boolean, volume:number}} o.settings
   * @param {import('../render/renderer.js').Renderer} o.renderer
   * @param {HTMLElement} o.touchSurface elemento che riceve i tocchi (il canvas)
   * @param {(result:object)=>void} o.onFinish
   * @param {(paused:boolean)=>void} o.onPauseChange
   * @param {(od:{ready:boolean, active:boolean})=>void} [o.onOverdriveState]
   */
  constructor(o) {
    Object.assign(this, o);
    this.strings ||= {};
    this.lanes = o.diff.lanes;
    this.notes = o.notes.map((n) => ({ ...n, hit: false, missed: false }));
    this.score = createScore(o.cfg);
    this.judgements = [...o.cfg.judgements].sort((a, b) => a.window - b.window);
    this.maxWindow = this.judgements[this.judgements.length - 1].window;
    this.keyMap = new Map();
    (o.cfg.keys[String(this.lanes)] || []).forEach((codes, lane) => codes.forEach((k) => this.keyMap.set(k, lane)));
    this.labels = o.cfg.key_labels[String(this.lanes)] || [];
    this.colors = o.cfg.lane_colors;
    this.downCount = new Array(this.lanes).fill(0); // tasti/dita che tengono premuta la corsia
    this.pressed = new Array(this.lanes).fill(false);
    this.laneFlash = new Array(this.lanes).fill(0);
    this.holding = new Array(this.lanes).fill(null);
    this.pointers = new Map(); // pointerId -> corsia
    this.touchUsed = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    this.scanFrom = 0;
    this.firstVisible = 0;
    this.lastJudgement = null;
    this.paused = false;
    this.finished = false;
    this.lookahead = o.cfg.lookahead_seconds / Math.max(0.25, o.settings.speed);
    this.duration = o.buffer.duration;
    this.lastFrame = performance.now();
    this.nextMilestone = o.cfg.combo.milestone_every;
    this.odState = '';
    this._onKeyDown = (e) => this.handleKey(e, true);
    this._onKeyUp = (e) => this.handleKey(e, false);
    this._onPointer = (e) => this.handlePointer(e);
    this._frame = () => this.frame();
  }

  /** Avvia conteggio, audio (dopo il lead-in) e ciclo di disegno. */
  start() {
    const ctx = this.audioCtx;
    this.master = ctx.createGain();
    this.master.gain.value = this.settings.volume;
    this.master.connect(ctx.destination);
    this.source = ctx.createBufferSource();
    this.source.buffer = this.buffer;
    this.source.connect(this.master);
    this.startAt = ctx.currentTime + this.cfg.lead_in;
    this.source.start(this.startAt);
    this.scheduleCountIn();
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    const s = this.touchSurface;
    if (s) for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) s.addEventListener(t, this._onPointer);
    this.requestWakeLock();
    this.raf = requestAnimationFrame(this._frame);
  }

  /** Conteggio "uno, due, tre, quattro" con il suono delle bacchette prima del brano. */
  scheduleCountIn() {
    const { beats, interval } = this.cfg.count_in;
    this.countTimes = [];
    for (let k = 0; k < beats; k++) {
      const t = -(beats - k) * interval;
      this.countTimes.push(t);
      const when = this.startAt + t;
      if (when < this.audioCtx.currentTime) continue;
      this.stickClick(when, k === beats - 1);
    }
  }

  /** Suono sintetico di bacchette (rumore filtrato breve). */
  stickClick(when, accent) {
    const ctx = this.audioCtx;
    const len = Math.round(ctx.sampleRate * 0.05);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.12));
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = accent ? 3200 : 2500;
    bp.Q.value = 3;
    const g = ctx.createGain();
    g.gain.value = (accent ? 0.9 : 0.6) * this.settings.volume;
    src.connect(bp).connect(g).connect(this.master);
    src.start(when);
  }

  async requestWakeLock() {
    try { this.wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* non supportato */ }
  }

  /**
   * Tempo (s) dell'audio udibile all'istante `perfMs` (orologio performance.now),
   * nel riferimento dell'AudioContext. Tiene conto della latenza di uscita.
   */
  audioNow(perfMs = performance.now()) {
    const ctx = this.audioCtx;
    const ago = (performance.now() - perfMs) / 1000;
    const base = ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0) - ago;
    if (ctx.getOutputTimestamp) {
      const ts = ctx.getOutputTimestamp();
      if (ts.performanceTime > 0 && ts.contextTime > 0) {
        const est = ts.contextTime + (perfMs - ts.performanceTime) / 1000;
        // dopo una pausa il timestamp resta "vecchio" per un attimo e la stima
        // includerebbe tutta la durata della pausa: in quel caso si usa currentTime
        if (Math.abs(est - base) < this.cfg.clock_max_drift) return est;
      }
    }
    return base;
  }

  /**
   * Tempo nel brano (s) all'istante `perfMs`, compensato con la calibrazione.
   * Per tasti e tocchi si passa `event.timeStamp`: conta il momento della pressione.
   */
  songTime(perfMs) {
    if (this.paused) return this.pausedTime;
    return this.audioNow(perfMs) - this.startAt - this.settings.offset_ms / 1000;
  }

  pause() {
    if (this.paused || this.finished) return;
    this.pausedTime = this.songTime();
    this.paused = true;
    this.releaseAll();
    this.audioCtx.suspend();
    this.onPauseChange?.(true);
  }

  resume() {
    if (!this.paused) return;
    this.audioCtx.resume().then(() => {
      this.paused = false;
      this.lastFrame = performance.now();
      this.onPauseChange?.(false);
    });
  }

  togglePause() { this.paused ? this.resume() : this.pause(); }

  /** Interrompe la partita senza risultati. */
  quit() {
    this.cleanup();
    if (this.audioCtx.state === 'suspended') this.audioCtx.resume();
  }

  cleanup() {
    this.finished = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    const s = this.touchSurface;
    if (s) for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) s.removeEventListener(t, this._onPointer);
    this.wakeLock?.release?.().catch(() => {});
    try { this.source.stop(); } catch { /* già fermo */ }
    this.source.disconnect();
    this.master.disconnect();
  }

  /* ---------- input ---------- */

  handleKey(e, down) {
    if (e.code === 'Escape' && down) {
      e.preventDefault();
      this.togglePause();
      return;
    }
    if (this.paused || this.finished) return;
    if (this.cfg.overdrive_keys.includes(e.code)) {
      e.preventDefault();
      if (down && !e.repeat) this.tryOverdrive();
      return;
    }
    const lane = this.keyMap.get(e.code);
    if (lane === undefined) return;
    e.preventDefault();
    if (e.repeat) return;
    this.touchUsed = false;
    const t = this.songTime(e.timeStamp > 0 ? e.timeStamp : undefined);
    down ? this.laneDown(lane, t) : this.laneUp(lane);
  }

  /** Tocchi e mouse sul canvas: ogni dito tiene premuta la corsia sotto di sé. */
  handlePointer(e) {
    if (this.paused || this.finished) return;
    if (e.pointerType === 'mouse' && e.type === 'pointermove' && !this.pointers.has(e.pointerId)) return;
    e.preventDefault();
    const t = this.songTime(e.timeStamp > 0 ? e.timeStamp : undefined);
    const prev = this.pointers.get(e.pointerId);
    if (e.type === 'pointerdown') {
      if (e.pointerType !== 'mouse') this.touchUsed = true;
      try { this.touchSurface.setPointerCapture?.(e.pointerId); } catch { /* puntatore non catturabile */ }
      const lane = this.renderer.laneAt(this.lanes, e.clientX);
      this.pointers.set(e.pointerId, lane);
      this.laneDown(lane, t);
    } else if (e.type === 'pointermove') {
      if (prev === undefined) return;
      const lane = this.renderer.laneAt(this.lanes, e.clientX);
      if (lane !== prev) {
        // scivolare su un'altra corsia = rilascia la vecchia, premi la nuova
        this.laneUp(prev);
        this.pointers.set(e.pointerId, lane);
        this.laneDown(lane, t);
      }
    } else if (prev !== undefined) {
      this.pointers.delete(e.pointerId);
      this.laneUp(prev);
    }
  }

  laneDown(lane, t) {
    this.downCount[lane]++;
    this.pressed[lane] = true;
    this.press(lane, t);
  }

  laneUp(lane) {
    this.downCount[lane] = Math.max(0, this.downCount[lane] - 1);
    this.pressed[lane] = this.downCount[lane] > 0;
  }

  releaseAll() {
    this.downCount.fill(0);
    this.pressed.fill(false);
    this.pointers.clear();
  }

  /** Attiva l'overdrive se carico (tastiera, pulsante a schermo). */
  tryOverdrive() {
    if (this.paused || this.finished) return;
    if (activateOverdrive(this.score, this.cfg)) {
      this.renderer.event('overdrive', { lanes: this.lanes });
      navigator.vibrate?.(60);
    }
  }

  /** Pressione di una corsia al tempo t. */
  press(lane, t) {
    let best = null, bestD = Infinity;
    for (let i = this.scanFrom; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.t > t + this.maxWindow) break;
      if (n.lane !== lane || n.hit || n.missed) continue;
      const d = Math.abs(n.t - t);
      if (d < bestD) { best = n; bestD = d; }
    }
    if (!best) return; // pressione a vuoto: nessuna penalità
    const j = judge(t - best.t, this.judgements);
    if (!j) return;
    best.hit = true;
    registerHit(this.score, j, this.cfg);
    this.lastJudgement = { label: j.label, color: j.color, age: 0 };
    this.laneFlash[lane] = 1;
    this.renderer.event('hit', { lanes: this.lanes, lane, color: this.colors[lane], perfect: j.id === 'perfect' });
    if (best.len > 0) { this.holding[lane] = best; best.sustainFrom = best.t; }
    if (this.score.combo >= this.nextMilestone) {
      const ph = this.strings.milestone_phrases || ['ROCK ON!'];
      this.renderer.event('milestone', { lanes: this.lanes, combo: this.nextMilestone, phrase: ph[Math.floor(Math.random() * ph.length)] });
      this.nextMilestone += this.cfg.combo.milestone_every;
    }
  }

  miss(note) {
    note.missed = true;
    registerMiss(this.score, this.cfg);
    this.nextMilestone = this.cfg.combo.milestone_every;
    this.lastJudgement = { label: this.cfg.miss.label, color: this.cfg.miss.color, age: 0 };
    this.renderer.event('miss', { lanes: this.lanes, lane: note.lane });
    // "smorza" il volume per un attimo, come una nota sbagliata
    const g = this.master.gain, now = this.audioCtx.currentTime, vol = this.settings.volume;
    g.cancelScheduledValues(now);
    g.setValueAtTime(vol * this.cfg.miss.volume_dip, now);
    g.linearRampToValueAtTime(vol, now + this.cfg.miss.volume_dip_time);
  }

  /** Testo del conteggio iniziale da mostrare al tempo t (o null). */
  countInAt(t) {
    const words = this.strings.count_in || ['1', '2', '3', '4!'];
    for (let k = this.countTimes.length - 1; k >= 0; k--) {
      if (t >= this.countTimes[k]) {
        const age = t - this.countTimes[k];
        return age < this.cfg.count_in.interval ? { text: words[k] ?? '', age } : null;
      }
    }
    return null;
  }

  /* ---------- ciclo ---------- */

  frame() {
    if (this.finished) return;
    this.raf = requestAnimationFrame(this._frame);
    const nowPerf = performance.now();
    const dt = this.paused ? 0 : Math.min(0.1, (nowPerf - this.lastFrame) / 1000);
    this.lastFrame = nowPerf;
    const t = this.songTime();
    // le note si disegnano leggermente "in avanti": il frame appare a schermo dopo
    const tv = t + (this.paused ? 0 : this.cfg.visual_lead_seconds);

    if (!this.paused) {
      while (this.scanFrom < this.notes.length && this.notes[this.scanFrom].t < t - this.maxWindow) {
        const n = this.notes[this.scanFrom++];
        if (!n.hit && !n.missed) this.miss(n);
      }
      for (let l = 0; l < this.lanes; l++) {
        const n = this.holding[l];
        if (!n) continue;
        const end = n.t + n.len;
        const upTo = Math.min(t, end);
        if (upTo > n.sustainFrom) { registerSustain(this.score, upTo - n.sustainFrom, this.cfg); n.sustainFrom = upTo; }
        if (t >= end) this.holding[l] = null;
        else if (!this.pressed[l] && t < end - this.cfg.sustain.release_grace) { n.len = Math.max(0, t - n.t); this.holding[l] = null; }
        if (this.holding[l]) this.laneFlash[l] = Math.max(this.laneFlash[l], 0.5);
      }
      tickOverdrive(this.score, dt, this.cfg);
      for (let l = 0; l < this.lanes; l++) this.laneFlash[l] = Math.max(0, this.laneFlash[l] - dt * 4);
      if (this.lastJudgement) this.lastJudgement.age += dt;
      while (this.firstVisible < this.notes.length && this.notes[this.firstVisible].t + this.notes[this.firstVisible].len < t - 0.3) this.firstVisible++;
    }

    const ready = !this.score.overdriveActive && this.score.overdrive >= this.cfg.overdrive.min_to_activate;
    const odState = this.score.overdriveActive ? 'active' : ready ? 'ready' : '';
    if (odState !== this.odState) {
      this.odState = odState;
      this.onOverdriveState?.({ ready, active: this.score.overdriveActive });
    }

    this.renderer.draw({
      now: tv, dt, lanes: this.lanes, beats: this.beats, colors: this.colors, labels: this.labels,
      notes: this.notes, firstNote: this.firstVisible, lookahead: this.lookahead,
      pressed: this.pressed, holding: this.holding, laneFlash: this.laneFlash,
      score: this.score, multiplier: totalMultiplier(this.score, this.cfg),
      maxMultiplier: this.cfg.combo.max_multiplier, comboMultiplier: comboMultiplier(this.score.combo, this.cfg),
      notesPerMultiplier: this.cfg.combo.notes_per_multiplier,
      overdriveMin: this.cfg.overdrive.min_to_activate,
      title: this.song.title, artist: this.song.artist, difficultyName: this.diff.name,
      progress: t / this.duration, judgement: this.lastJudgement,
      countIn: t < 0.3 ? this.countInAt(t) : null, touch: this.touchUsed,
    });

    if (this.paused) return;
    const failed = !this.settings.no_fail && this.score.energy <= 0;
    if (failed || t > this.duration + 0.5) this.finish(failed);
  }

  finish(failed) {
    this.cleanup();
    const s = this.score;
    const acc = accuracy(s);
    this.onFinish?.({
      failed,
      score: Math.floor(s.score),
      maxCombo: s.maxCombo,
      counts: { ...s.counts },
      total: this.notes.length,
      accuracy: acc,
      stars: failed ? 0 : starsFor(acc, this.cfg.star_thresholds),
    });
  }
}
