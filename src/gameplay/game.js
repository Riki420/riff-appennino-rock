/**
 * Sessione di gioco: riproduzione audio, orologio sincronizzato, input,
 * giudizio delle note, note tenute, overdrive, fine partita.
 * Comunica con l'interfaccia solo tramite callback (onFinish, onPauseChange).
 * Design: design/gdd/rhythm-core.md
 */
import {
  createScore, judge, registerHit, registerMiss, registerSustain,
  activateOverdrive, tickOverdrive, totalMultiplier, accuracy, starsFor,
} from './scoring.js';

export class Game {
  /**
   * @param {object} o
   * @param {object} o.cfg config di gameplay
   * @param {AudioContext} o.audioCtx
   * @param {AudioBuffer} o.buffer audio decodificato
   * @param {{t:number,lane:number,len:number}[]} o.notes spartito
   * @param {{step:number,values:number[]}} o.env inviluppo energia
   * @param {number[]} [o.beats] tempi dei battiti (per le linee sulla tastiera)
   * @param {object} o.diff difficoltà
   * @param {{title:string, artist:string}} o.song
   * @param {{speed:number, offset_ms:number, no_fail:boolean, volume:number}} o.settings
   * @param {import('../render/renderer.js').Renderer} o.renderer
   * @param {(result:object)=>void} o.onFinish
   * @param {(paused:boolean)=>void} o.onPauseChange
   */
  constructor(o) {
    Object.assign(this, o);
    this.lanes = o.diff.lanes;
    this.notes = o.notes.map((n) => ({ ...n, hit: false, missed: false }));
    this.score = createScore(o.cfg);
    this.judgements = [...o.cfg.judgements].sort((a, b) => a.window - b.window);
    this.maxWindow = this.judgements[this.judgements.length - 1].window;
    this.keyMap = new Map();
    (o.cfg.keys[String(this.lanes)] || []).forEach((codes, lane) => codes.forEach((k) => this.keyMap.set(k, lane)));
    this.labels = o.cfg.key_labels[String(this.lanes)] || [];
    this.colors = o.cfg.lane_colors;
    this.pressed = new Array(this.lanes).fill(false);
    this.laneFlash = new Array(this.lanes).fill(0);
    this.holding = new Array(this.lanes).fill(null);
    this.scanFrom = 0;
    this.firstVisible = 0;
    this.lastJudgement = null;
    this.paused = false;
    this.finished = false;
    this.lookahead = o.cfg.lookahead_seconds / Math.max(0.25, o.settings.speed);
    this.duration = o.buffer.duration;
    this.lastFrame = performance.now();
    this._onKeyDown = (e) => this.handleKey(e, true);
    this._onKeyUp = (e) => this.handleKey(e, false);
    this._frame = () => this.frame();
  }

  /** Avvia l'audio (dopo il lead-in) e il ciclo di disegno. */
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
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    this.raf = requestAnimationFrame(this._frame);
  }

  /**
   * Tempo (s) dell'audio udibile all'istante `perfMs` (orologio performance.now),
   * nel riferimento dell'AudioContext. Tiene conto della latenza di uscita.
   */
  audioNow(perfMs = performance.now()) {
    const ctx = this.audioCtx;
    if (ctx.getOutputTimestamp) {
      const ts = ctx.getOutputTimestamp();
      if (ts.performanceTime > 0 && ts.contextTime > 0) {
        return ts.contextTime + (perfMs - ts.performanceTime) / 1000;
      }
    }
    return ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0) - (performance.now() - perfMs) / 1000;
  }

  /**
   * Tempo nel brano (s) all'istante `perfMs`, compensato con la calibrazione.
   * Per i tasti si passa `event.timeStamp`: conta il momento della pressione,
   * non quello in cui il browser ha elaborato l'evento.
   */
  songTime(perfMs) {
    if (this.paused) return this.pausedTime;
    return this.audioNow(perfMs) - this.startAt - this.settings.offset_ms / 1000;
  }

  pause() {
    if (this.paused || this.finished) return;
    this.pausedTime = this.songTime();
    this.paused = true;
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
    try { this.source.stop(); } catch { /* già fermo */ }
    this.source.disconnect();
    this.master.disconnect();
  }

  handleKey(e, down) {
    if (e.code === 'Escape' && down) {
      e.preventDefault();
      this.paused ? this.resume() : this.pause();
      return;
    }
    if (this.paused || this.finished) return;
    if (this.cfg.overdrive_keys.includes(e.code)) {
      e.preventDefault();
      if (down && !e.repeat && activateOverdrive(this.score, this.cfg)) this.renderer.burst(this.renderer.layout(this.lanes), Math.floor(this.lanes / 2), '#ffffff', true);
      return;
    }
    const lane = this.keyMap.get(e.code);
    if (lane === undefined) return;
    e.preventDefault();
    if (e.repeat) return;
    this.pressed[lane] = down;
    if (down) this.press(lane, this.songTime(e.timeStamp > 0 ? e.timeStamp : undefined));
  }

  /** Pressione di un tasto corsia al tempo t. */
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
    this.renderer.burst(this.renderer.layout(this.lanes), lane, this.colors[lane], j.id === 'perfect');
    if (best.len > 0) { this.holding[lane] = best; best.sustainFrom = best.t; }
  }

  miss(note) {
    note.missed = true;
    registerMiss(this.score, this.cfg);
    this.lastJudgement = { label: this.cfg.miss.label, color: this.cfg.miss.color, age: 0 };
    // "smorza" il volume per un attimo, come una nota sbagliata
    const g = this.master.gain, now = this.audioCtx.currentTime, vol = this.settings.volume;
    g.cancelScheduledValues(now);
    g.setValueAtTime(vol * this.cfg.miss.volume_dip, now);
    g.linearRampToValueAtTime(vol, now + this.cfg.miss.volume_dip_time);
  }

  /** Fattore 0..1 di "pulsazione" dalla musica, per lo sfondo. */
  pulseAt(t) {
    const e = this.env;
    if (!e || t < 0) return 0;
    return e.values[Math.min(e.values.length - 1, Math.floor(t / e.step))] || 0;
  }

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
      // note mancate
      while (this.scanFrom < this.notes.length && this.notes[this.scanFrom].t < t - this.maxWindow) {
        const n = this.notes[this.scanFrom++];
        if (!n.hit && !n.missed) this.miss(n);
      }
      // note tenute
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

    this.renderer.draw({
      now: tv, dt, lanes: this.lanes, beats: this.beats, colors: this.colors, labels: this.labels,
      notes: this.notes, firstNote: this.firstVisible, lookahead: this.lookahead,
      pressed: this.pressed, holding: this.holding, laneFlash: this.laneFlash,
      score: this.score, multiplier: totalMultiplier(this.score, this.cfg),
      overdriveMin: this.cfg.overdrive.min_to_activate,
      title: this.song.title, artist: this.song.artist, difficultyName: this.diff.name,
      progress: t / this.duration, judgement: this.lastJudgement,
      countdown: t < 0 ? -t : 0, pulse: this.pulseAt(t),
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
