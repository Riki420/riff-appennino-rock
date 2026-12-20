/**
 * Disegno su canvas in stile "palco rock": tastiera in prospettiva, note,
 * fari, pubblico, fiamme, fulmini, scintille e HUD responsive.
 * Riceve uno snapshot della partita e degli eventi (hit, miss, overdrive…):
 * non modifica mai lo stato di gioco.
 */

const PERSPECTIVE_K = 3.2;          // curvatura della prospettiva (estetica)
const FONT = '"Bebas Neue", Impact, "Arial Narrow", sans-serif';
const rand = (a, b) => a + Math.random() * (b - a);

export class Renderer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {object} [strings] testi da assets/data/ui_strings_it.json
   */
  constructor(canvas, strings = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.strings = strings;
    this.particles = [];
    this.rings = [];
    this.bolts = [];
    this.banners = [];
    this.flash = 0;       // lampo bianco (overdrive)
    this.redFlash = 0;    // vignetta rossa (nota mancata)
    this.shake = 0;
    this.time = 0;
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    this.crowd = Array.from({ length: 26 }, (_, i) => ({ x: i / 25, h: rand(0.75, 1.15), phase: rand(0, 1), horns: Math.random() < 0.45, hue: rand(0, 1) }));
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const coarse = window.matchMedia?.('(pointer: coarse)').matches;
    const dpr = Math.min(coarse ? 1.75 : 2, window.devicePixelRatio || 1);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.dpr = dpr;
  }

  /** Geometria responsive della tastiera per n corsie. */
  layout(lanes) {
    const portrait = this.w < this.h * 0.9;
    const laneW = portrait
      ? Math.min(150, (this.w * 0.94) / lanes)
      : Math.min(130, (this.w * 0.6) / lanes, (this.h * 0.85) / lanes);
    return {
      cx: this.w / 2,
      strikeY: this.h * (portrait ? 0.82 : 0.84),
      horizonY: this.h * (portrait ? 0.2 : 0.13),
      laneW,
      lanes,
      portrait,
      compact: portrait || this.w < 760,
    };
  }

  /** Corsia sotto la coordinata x (per i comandi touch). */
  laneAt(lanes, x) {
    const L = this.layout(lanes);
    const left = L.cx - (lanes * L.laneW) / 2;
    return Math.max(0, Math.min(lanes - 1, Math.floor((x - left) / L.laneW)));
  }

  scale(z) { return 1 / (1 + Math.max(-0.2, z) * PERSPECTIVE_K); }

  /** Proietta (posizione corsia continua, profondità 0..1) in pixel. */
  project(L, lanePos, z) {
    const s = this.scale(z);
    const s1 = this.scale(1);
    const y = L.strikeY - (L.strikeY - L.horizonY) * (1 - s) / (1 - s1);
    const x = L.cx + (lanePos - L.lanes / 2) * L.laneW * s;
    return { x, y, s };
  }

  /**
   * Eventi visivi dalla partita.
   * @param {'hit'|'miss'|'overdrive'|'milestone'} type
   * @param {object} d dati dell'evento
   */
  event(type, d) {
    const L = this.layout(d.lanes);
    if (type === 'hit') {
      const p = this.project(L, d.lane + 0.5, 0);
      const n = d.perfect ? 20 : 11;
      for (let i = 0; i < n; i++) {
        const a = rand(-Math.PI, 0), v = rand(140, d.perfect ? 520 : 320);
        this.particles.push({ x: p.x, y: p.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rand(0.35, 0.7), max: 0.7, color: Math.random() < 0.4 ? '#fff3b0' : d.color, size: rand(2, 4.5), g: 900 });
      }
      this.rings.push({ x: p.x, y: p.y, r: L.laneW * 0.3, life: 0.35, max: 0.35, color: d.color });
    } else if (type === 'miss') {
      this.redFlash = 0.35;
      this.shake = Math.max(this.shake, 3);
    } else if (type === 'overdrive') {
      this.flash = 0.6;
      this.shake = Math.max(this.shake, 14);
      for (let i = 0; i < 3; i++) this.bolts.push(this.makeBolt(L));
      this.banners.push({ text: this.strings.overdrive_on || 'OVERDRIVE!', sub: '', life: 1.4, max: 1.4, color: '#d9c2ff' });
    } else if (type === 'milestone') {
      this.shake = Math.max(this.shake, 8);
      this.banners.push({ text: `${d.combo} COMBO`, sub: d.phrase, life: 1.6, max: 1.6, color: '#ffd23f' });
      for (let i = 0; i < 40; i++) {
        const side = i % 2 ? 1 : -1;
        const p = this.project(L, side > 0 ? L.lanes : 0, 0);
        this.particles.push({ x: p.x, y: p.y, vx: side * rand(40, 260), vy: rand(-700, -300), life: rand(0.6, 1.1), max: 1.1, color: Math.random() < 0.5 ? '#ff7a1a' : '#ffd23f', size: rand(3, 6), g: 900 });
      }
    }
  }

  makeBolt(L) {
    const x0 = rand(this.w * 0.15, this.w * 0.85);
    const target = this.project(L, rand(0, L.lanes), rand(0.2, 0.9));
    const pts = [[x0, 0]];
    const steps = 9;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      pts.push([x0 + (target.x - x0) * t + rand(-40, 40) * (1 - t * 0.5), target.y * t]);
    }
    return { pts, life: 0.45, max: 0.45 };
  }

  /** Impulso 0..1 sull'ultimo battito e indice del battito corrente. */
  beatInfo(v) {
    const b = v.beats;
    if (!b || b.length < 2 || v.now < b[0]) {
      const period = 0.5, ph = ((v.now % period) + period) % period;
      return { pulse: Math.exp(-ph * 7), index: Math.floor(v.now / period), period };
    }
    let lo = 0, hi = b.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (b[m] <= v.now) lo = m; else hi = m - 1; }
    const period = lo + 1 < b.length ? b[lo + 1] - b[lo] : 0.5;
    return { pulse: Math.exp(-(v.now - b[lo]) * 7), index: lo, period };
  }

  /**
   * Disegna un frame.
   * @param {object} v snapshot della partita (vedi Game.frame)
   */
  draw(v) {
    const c = this.ctx;
    const L = this.layout(v.lanes);
    const dt = v.dt;
    this.time += dt;
    const beat = this.beatInfo(v);
    v.beat = beat;
    const od = v.score.overdriveActive;
    const motion = this.reducedMotion ? 0 : 1;

    c.save();
    if (this.shake > 0 && motion) {
      c.translate(rand(-this.shake, this.shake), rand(-this.shake, this.shake));
      this.shake = Math.max(0, this.shake - dt * 40);
    }

    this.drawStage(c, L, v, beat, od, motion);
    this.drawCrowd(c, L, beat, motion);
    this.drawHighway(c, L, v, beat, od);
    this.drawNotes(c, L, v);
    this.drawStrikeButtons(c, L, v, od);
    if (v.multiplier >= v.maxMultiplier || od) this.spawnFlames(L, od, dt);
    this.drawEffects(c, L, dt);
    c.restore();

    this.drawHud(c, L, v);
    this.drawBanners(c, L, v, dt);
    this.drawScreenFlashes(c, dt);
  }

  /* ---------- palco ---------- */

  drawStage(c, L, v, beat, od, motion) {
    const bg = c.createLinearGradient(0, 0, 0, this.h);
    bg.addColorStop(0, od ? '#160829' : '#140605');
    bg.addColorStop(0.5, od ? '#1f0c3a' : '#1c0806');
    bg.addColorStop(1, '#070303');
    c.fillStyle = bg;
    c.fillRect(-20, -20, this.w + 40, this.h + 40);

    // fari che oscillano e lampeggiano sul battito
    const beams = 5;
    c.save();
    c.globalCompositeOperation = 'lighter';
    for (let i = 0; i < beams; i++) {
      const bx = this.w * (0.1 + (0.8 * i) / (beams - 1));
      const ang = motion ? Math.sin(this.time * (0.5 + i * 0.13) + i * 1.7) * 0.45 : (i - 2) * 0.15;
      const len = this.h * 1.1;
      const spread = 0.13;
      const onBeat = beat.index % beams === i ? beat.pulse : 0;
      const alpha = 0.05 + 0.16 * onBeat + (od ? 0.05 : 0);
      const col = od ? [170, 120, 255] : i % 2 ? [255, 120, 40] : [255, 210, 140];
      const g = c.createLinearGradient(bx, 0, bx, len);
      g.addColorStop(0, `rgba(${col},${alpha * 2})`);
      g.addColorStop(1, `rgba(${col},0)`);
      c.fillStyle = g;
      c.beginPath();
      c.moveTo(bx, -10);
      c.lineTo(bx + Math.sin(ang - spread) * len, Math.cos(ang - spread) * len);
      c.lineTo(bx + Math.sin(ang + spread) * len, Math.cos(ang + spread) * len);
      c.closePath();
      c.fill();
    }
    c.restore();

    // traliccio con lampade
    c.fillStyle = '#1b1514';
    c.fillRect(0, 0, this.w, 14);
    for (let i = 0; i < beams; i++) {
      const bx = this.w * (0.1 + (0.8 * i) / (beams - 1));
      const lit = beat.index % beams === i ? beat.pulse : 0;
      c.fillStyle = `rgba(255,${200 - lit * 60},${120 - lit * 80},${0.35 + lit * 0.65})`;
      c.beginPath(); c.arc(bx, 12, 7, 0, Math.PI * 2); c.fill();
    }

    // amplificatori sul fondo del palco, ai lati
    // amplificatori in piedi accanto al fondo della tastiera, sotto l'HUD
    const ampH = Math.min(this.h * 0.2, 170, this.w * 0.2), ampW = ampH * 0.8;
    const floorY = L.horizonY + ampH + this.h * 0.02;
    for (const side of [-1, 1]) {
      const edge = this.project(L, side < 0 ? 0 : L.lanes, 1);
      for (let k = 0; k < 2; k++) {
        const x = edge.x + side * (14 + k * (ampW + 6)) - (side < 0 ? ampW : 0);
        if (x + ampW < 0 || x > this.w) continue;
        this.drawAmp(c, x, floorY - ampH, ampW, ampH, beat.pulse);
      }
    }
  }

  drawAmp(c, x, y, w, h, pulse) {
    c.fillStyle = '#1a1210';
    c.fillRect(x, y, w, h);
    c.strokeStyle = '#3b2e28';
    c.lineWidth = 3;
    c.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
    c.fillStyle = '#2b201c';
    c.fillRect(x + 4, y + 4, w - 8, h * 0.16);
    // coni che "spingono" sul battito
    const r = Math.min(w, h * 0.84) * 0.22 * (1 + pulse * 0.08);
    for (const [fx, fy] of [[0.3, 0.42], [0.7, 0.42], [0.3, 0.76], [0.7, 0.76]]) {
      const cx = x + w * fx, cy = y + h * fy;
      const g = c.createRadialGradient(cx, cy, r * 0.1, cx, cy, r);
      g.addColorStop(0, '#3a302c');
      g.addColorStop(0.35, '#0d0908');
      g.addColorStop(1, '#251c19');
      c.fillStyle = g;
      c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fill();
    }
    c.fillStyle = `rgba(255,80,20,${0.4 + pulse * 0.6})`;
    c.fillRect(x + w * 0.78, y + h * 0.07, 5, 5);
  }

  drawCrowd(c, L, beat, motion) {
    // pubblico in primo piano ai lati, salta sul battito
    const baseY = this.h + 6;
    const unit = Math.max(26, Math.min(48, this.w / 26));
    const left = L.cx - (L.lanes * L.laneW) / 2;
    const right = L.cx + (L.lanes * L.laneW) / 2;
    c.save();
    for (const p of this.crowd) {
      const x = p.x * this.w;
      if (x > left - unit * 0.3 && x < right + unit * 0.3) continue;
      const jump = motion ? beat.pulse * unit * 0.35 * (0.6 + 0.4 * Math.sin(p.phase * 6.28 + beat.index)) : 0;
      const hgt = unit * 2.1 * p.h;
      const y = baseY - jump;
      const shade = 10 + Math.round(p.hue * 10);
      c.fillStyle = `rgb(${shade + 6},${shade},${shade})`;
      // corpo + testa
      c.beginPath();
      c.ellipse(x, y - hgt * 0.35, unit * 0.5, hgt * 0.4, 0, 0, Math.PI * 2);
      c.fill();
      c.beginPath();
      c.arc(x, y - hgt * 0.82, unit * 0.27, 0, Math.PI * 2);
      c.fill();
      // braccio alzato con le corna 🤘
      if (p.horns) {
        const ax = x + unit * 0.35, ay = y - hgt * 0.62;
        const hx = ax + unit * 0.15, hy = ay - unit * (1.0 + beat.pulse * 0.25 * motion);
        c.strokeStyle = c.fillStyle;
        c.lineWidth = unit * 0.16;
        c.lineCap = 'round';
        c.beginPath(); c.moveTo(ax, ay); c.lineTo(hx, hy); c.stroke();
        c.lineWidth = unit * 0.07;
        c.beginPath();
        c.moveTo(hx - unit * 0.06, hy); c.lineTo(hx - unit * 0.12, hy - unit * 0.22);
        c.moveTo(hx + unit * 0.06, hy); c.lineTo(hx + unit * 0.12, hy - unit * 0.22);
        c.stroke();
      }
    }
    c.restore();
  }

  /* ---------- tastiera ---------- */

  drawHighway(c, L, v, beat, od) {
    const tl = this.project(L, 0, 1), tr = this.project(L, v.lanes, 1);
    const bl = this.project(L, 0, -0.1), br = this.project(L, v.lanes, -0.1);
    const g = c.createLinearGradient(0, tl.y, 0, bl.y);
    g.addColorStop(0, od ? 'rgba(40,20,80,0.25)' : 'rgba(40,18,10,0.25)');
    g.addColorStop(1, od ? 'rgba(60,30,120,0.95)' : 'rgba(30,16,12,0.96)');
    c.fillStyle = g;
    c.beginPath(); c.moveTo(tl.x, tl.y); c.lineTo(tr.x, tr.y); c.lineTo(br.x, br.y); c.lineTo(bl.x, bl.y); c.closePath(); c.fill();

    // corsie illuminate quando premute
    for (let i = 0; i < v.lanes; i++) {
      const glow = Math.max(v.pressed[i] ? 0.35 : 0, v.laneFlash[i]);
      if (glow <= 0) continue;
      const a = this.project(L, i, 1), b = this.project(L, i + 1, 1);
      const d = this.project(L, i, 0), e = this.project(L, i + 1, 0);
      const lg = c.createLinearGradient(0, a.y, 0, d.y);
      lg.addColorStop(0, 'rgba(0,0,0,0)');
      lg.addColorStop(1, hexA(v.colors[i], 0.15 + 0.35 * glow));
      c.fillStyle = lg;
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.lineTo(e.x, e.y); c.lineTo(d.x, d.y); c.closePath(); c.fill();
    }

    // tasti (fret) sul battito, più marcati ogni 4
    const beats = v.beats;
    const times = [];
    if (beats && beats.length > 1) {
      let lo = 0, hi = beats.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (beats[m] < v.now) lo = m + 1; else hi = m; }
      for (let i = lo; i < beats.length && beats[i] < v.now + v.lookahead; i++) times.push([beats[i], i % 4 === 0]);
    } else {
      for (let t = Math.ceil(v.now / 0.5) * 0.5; t < v.now + v.lookahead; t += 0.5) times.push([t, false]);
    }
    for (const [t, strong] of times) {
      const z = (t - v.now) / v.lookahead;
      const a = this.project(L, 0, z), b = this.project(L, v.lanes, z);
      c.strokeStyle = strong ? 'rgba(230,220,210,0.38)' : 'rgba(200,190,180,0.14)';
      c.lineWidth = (strong ? 4 : 2) * a.s;
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    }

    // corde (separatori)
    for (let i = 1; i < v.lanes; i++) {
      const a = this.project(L, i, 1), b = this.project(L, i, -0.1);
      c.strokeStyle = 'rgba(255,255,255,0.1)';
      c.lineWidth = 1;
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    }

    // binari laterali che pulsano sul battito
    const railCol = od ? [180, 130, 255] : [255, 110, 30];
    for (const side of [0, v.lanes]) {
      const a = this.project(L, side, 1), b = this.project(L, side, -0.1);
      c.strokeStyle = `rgba(${railCol},${0.45 + beat.pulse * 0.55})`;
      c.lineWidth = 3 + beat.pulse * 3;
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
      c.strokeStyle = `rgba(${railCol},${0.12 + beat.pulse * 0.2})`;
      c.lineWidth = 12 + beat.pulse * 10;
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    }
  }

  drawNotes(c, L, v) {
    const visible = [];
    for (let i = v.firstNote; i < v.notes.length; i++) {
      const n = v.notes[i];
      if (n.t - v.now > v.lookahead) break;
      if (n.t + n.len < v.now - 0.25) continue;
      visible.push(n);
    }
    for (let i = visible.length - 1; i >= 0; i--) this.drawNote(c, L, v, visible[i]);
  }

  drawNote(c, L, v, n) {
    const od = v.score.overdriveActive;
    const color = od ? '#cdb3ff' : v.colors[n.lane];
    const z0 = Math.max(0, (n.t - v.now) / v.lookahead);
    if (n.len > 0 && !n.missed) {
      const z1 = Math.min(1, (n.t + n.len - v.now) / v.lookahead);
      if (z1 > z0) {
        const held = v.holding[n.lane] === n;
        const tw = held ? 0.17 : 0.11;
        const wob = held && !this.reducedMotion ? Math.sin(this.time * 40) * 0.03 : 0;
        const a = this.project(L, n.lane + 0.5 - tw + wob, z0), b = this.project(L, n.lane + 0.5 + tw + wob, z0);
        const d = this.project(L, n.lane + 0.5 - tw, z1), e = this.project(L, n.lane + 0.5 + tw, z1);
        c.fillStyle = hexA(color, held ? 0.95 : n.hit ? 0.3 : 0.7);
        c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.lineTo(e.x, e.y); c.lineTo(d.x, d.y); c.closePath(); c.fill();
      }
    }
    if (n.hit) return;
    const z = (n.t - v.now) / v.lookahead;
    const p = this.project(L, n.lane + 0.5, z);
    const r = L.laneW * 0.36 * p.s;
    c.globalAlpha = n.missed ? 0.25 : 1;
    // ombra
    c.fillStyle = 'rgba(0,0,0,0.5)';
    ellipse(c, p.x, p.y + r * 0.22, r, r * 0.45); c.fill();
    // bordo metallico
    c.fillStyle = '#d9d4cf';
    ellipse(c, p.x, p.y, r, r * 0.46); c.fill();
    c.fillStyle = '#4a4440';
    ellipse(c, p.x, p.y + r * 0.04, r * 0.92, r * 0.4); c.fill();
    // gemma colorata
    c.fillStyle = color;
    ellipse(c, p.x, p.y, r * 0.8, r * 0.34); c.fill();
    c.fillStyle = 'rgba(255,255,255,0.75)';
    ellipse(c, p.x - r * 0.15, p.y - r * 0.1, r * 0.35, r * 0.1); c.fill();
    c.globalAlpha = 1;
  }

  drawStrikeButtons(c, L, v, od) {
    const sl = this.project(L, 0, 0), sr = this.project(L, v.lanes, 0);
    c.strokeStyle = od ? '#e0ccff' : 'rgba(255,230,200,0.8)';
    c.lineWidth = 3;
    c.beginPath(); c.moveTo(sl.x - 6, sl.y); c.lineTo(sr.x + 6, sr.y); c.stroke();
    for (let i = 0; i < v.lanes; i++) {
      const p = this.project(L, i + 0.5, 0);
      const r = L.laneW * 0.4;
      const down = v.pressed[i];
      // anello metallico
      c.fillStyle = '#2a2624';
      ellipse(c, p.x, p.y + 3, r, r * 0.46); c.fill();
      c.lineWidth = Math.max(3, r * 0.12);
      c.strokeStyle = v.colors[i];
      c.fillStyle = down ? hexA(v.colors[i], 0.75) : 'rgba(12,8,7,0.9)';
      ellipse(c, p.x, p.y, r, r * 0.46);
      c.fill(); c.stroke();
      c.fillStyle = down ? '#140806' : 'rgba(255,240,225,0.8)';
      c.font = `${Math.round(r * 0.62)}px ${FONT}`;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      if (v.labels[i] && !v.touch) c.fillText(v.labels[i], p.x, p.y + 1);
    }
  }

  /* ---------- effetti ---------- */

  spawnFlames(L, od, dt) {
    if (this.reducedMotion) return;
    const n = Math.round(dt * 60 * 2);
    for (let k = 0; k < n; k++) {
      for (const side of [0, L.lanes]) {
        const z = rand(-0.05, 0.35);
        const p = this.project(L, side, z);
        this.particles.push({
          x: p.x + rand(-6, 6), y: p.y, vx: rand(-20, 20), vy: rand(-260, -120), life: rand(0.25, 0.55), max: 0.55,
          color: od ? (Math.random() < 0.5 ? '#b48cff' : '#ffffff') : (Math.random() < 0.5 ? '#ff7a1a' : '#ffd23f'), size: rand(3, 7) * p.s + 2, g: -100, flame: true,
        });
      }
    }
  }

  drawEffects(c, L, dt) {
    c.save();
    c.globalCompositeOperation = 'lighter';
    for (const p of this.particles) {
      p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += p.g * dt;
      const a = Math.max(0, p.life / p.max);
      c.globalAlpha = a;
      c.fillStyle = p.color;
      const s = p.flame ? p.size * (0.5 + a) : p.size;
      c.fillRect(p.x - s / 2, p.y - s / 2, s, s);
    }
    this.particles = this.particles.filter((p) => p.life > 0);
    if (this.particles.length > 900) this.particles.splice(0, this.particles.length - 900);

    for (const r of this.rings) {
      r.life -= dt;
      const t = 1 - r.life / r.max;
      c.globalAlpha = Math.max(0, 1 - t);
      c.strokeStyle = r.color;
      c.lineWidth = 4 * (1 - t) + 1;
      ellipse(c, r.x, r.y, r.r * (1 + t * 1.6), r.r * 0.46 * (1 + t * 1.6));
      c.stroke();
    }
    this.rings = this.rings.filter((r) => r.life > 0);

    for (const b of this.bolts) {
      b.life -= dt;
      const a = Math.max(0, b.life / b.max);
      for (const [w, col] of [[10, `rgba(160,110,255,${a * 0.5})`], [3, `rgba(255,255,255,${a})`]]) {
        c.strokeStyle = col;
        c.lineWidth = w;
        c.beginPath();
        b.pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
        c.stroke();
      }
    }
    this.bolts = this.bolts.filter((b) => b.life > 0);
    c.restore();
  }

  drawScreenFlashes(c, dt) {
    if (this.flash > 0) {
      c.fillStyle = `rgba(230,215,255,${this.flash * 0.6})`;
      c.fillRect(0, 0, this.w, this.h);
      this.flash = Math.max(0, this.flash - dt * 2);
    }
    if (this.redFlash > 0) {
      const g = c.createRadialGradient(this.w / 2, this.h / 2, Math.min(this.w, this.h) * 0.3, this.w / 2, this.h / 2, Math.max(this.w, this.h) * 0.75);
      g.addColorStop(0, 'rgba(200,0,0,0)');
      g.addColorStop(1, `rgba(200,0,0,${this.redFlash})`);
      c.fillStyle = g;
      c.fillRect(0, 0, this.w, this.h);
      this.redFlash = Math.max(0, this.redFlash - dt * 1.5);
    }
  }

  /* ---------- HUD ---------- */

  drawHud(c, L, v) {
    const s = v.score;
    const u = Math.max(0.7, Math.min(1.2, Math.min(this.w, this.h) / 760));
    const pad = 14 * u + 6;
    c.textBaseline = 'alphabetic';

    // avanzamento
    c.fillStyle = 'rgba(255,255,255,0.1)';
    c.fillRect(0, 0, this.w, 5);
    const pg = c.createLinearGradient(0, 0, this.w, 0);
    pg.addColorStop(0, '#e1140a'); pg.addColorStop(1, '#ffd23f');
    c.fillStyle = pg;
    c.fillRect(0, 0, this.w * Math.max(0, Math.min(1, v.progress)), 5);

    // titolo (a sinistra) — lascia spazio al pulsante di pausa al centro
    const maxTitleW = this.w / 2 - 40 - pad;
    c.textAlign = 'left';
    c.fillStyle = '#fff';
    c.font = `${Math.round(26 * u)}px ${FONT}`;
    c.fillText(fit(c, v.title, maxTitleW), pad, pad + 22 * u);
    c.fillStyle = 'rgba(255,220,190,0.65)';
    c.font = `${Math.round(15 * u)}px system-ui, sans-serif`;
    c.fillText(fit(c, `${v.artist} · ${v.difficultyName}`, maxTitleW), pad, pad + 42 * u);

    // punteggio e moltiplicatore (a destra)
    c.textAlign = 'right';
    c.fillStyle = '#fff';
    c.font = `${Math.round(40 * u)}px ${FONT}`;
    c.fillText(Math.floor(s.score).toLocaleString('it-IT'), this.w - pad, pad + 30 * u);
    this.drawMultiplier(c, this.w - pad - 26 * u, pad + 64 * u, 22 * u, v);
    if (s.combo > 1) {
      c.textAlign = 'right';
      c.fillStyle = 'rgba(255,230,200,0.85)';
      c.font = `${Math.round(20 * u)}px ${FONT}`;
      c.fillText(`${s.combo} COMBO`, this.w - pad - 56 * u, pad + 71 * u);
    }

    // barre energia e overdrive
    const ready = s.overdrive >= v.overdriveMin && !s.overdriveActive;
    const eCol = s.energy < 0.25 ? '#ff3b30' : s.energy < 0.5 ? '#ff9500' : '#5cff8a';
    const oCol = s.overdriveActive ? '#ffffff' : '#9b6bff';
    const sl = this.project(L, 0, 0), sr = this.project(L, v.lanes, 0);
    if (L.compact || sl.x < 70) {
      const y = pad + 84 * u, bw = Math.min(180, this.w * 0.3), bh = 9 * u;
      hbar(c, pad, y, bw, bh, s.energy, eCol, 'ENERGIA', u);
      hbar(c, this.w - pad - bw, y, bw, bh, s.overdrive, oCol, ready ? (this.strings.overdrive_ready || 'OVERDRIVE PRONTO') : 'OVERDRIVE', u, ready);
    } else {
      const barH = this.h * 0.36, barW = 14, by = sl.y - barH;
      vbar(c, sl.x - 50, by, barW, barH, s.energy, eCol, 'ENERGIA');
      vbar(c, sr.x + 36, by, barW, barH, s.overdrive, oCol, ready ? 'PRONTO!' : 'OVERDRIVE', ready);
    }

    // giudizio
    if (v.judgement && v.judgement.age < 0.6) {
      const a = 1 - v.judgement.age / 0.6;
      c.globalAlpha = a;
      c.textAlign = 'center';
      c.font = `${Math.round((34 + 14 * a) * u)}px ${FONT}`;
      c.lineWidth = 5;
      c.strokeStyle = 'rgba(0,0,0,0.7)';
      const y = L.strikeY - L.laneW * 1.5 - (1 - a) * 20;
      c.strokeText(v.judgement.label, L.cx, y);
      c.fillStyle = v.judgement.color;
      c.fillText(v.judgement.label, L.cx, y);
      c.globalAlpha = 1;
    }
  }

  /** Badge del moltiplicatore con anello di avanzamento verso il successivo. */
  drawMultiplier(c, x, y, r, v) {
    const s = v.score;
    const per = v.notesPerMultiplier;
    const frac = v.multiplier >= v.maxMultiplier ? 1 : (s.combo % per) / per;
    c.fillStyle = 'rgba(10,6,5,0.85)';
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
    c.strokeStyle = 'rgba(255,255,255,0.15)';
    c.lineWidth = 4;
    c.beginPath(); c.arc(x, y, r - 2, 0, Math.PI * 2); c.stroke();
    c.strokeStyle = s.overdriveActive ? '#c9a8ff' : v.multiplier >= v.maxMultiplier ? '#ff7a1a' : '#ffd23f';
    c.beginPath(); c.arc(x, y, r - 2, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2); c.stroke();
    c.fillStyle = '#fff';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = `${Math.round(r * 1.05)}px ${FONT}`;
    c.fillText(`x${v.multiplier}`, x, y + 1);
    c.textBaseline = 'alphabetic';
  }

  drawBanners(c, L, v, dt) {
    const u = Math.max(0.7, Math.min(1.3, Math.min(this.w, this.h) / 700));
    // conteggio iniziale "UNO DUE TRE QUATTRO!"
    if (v.countIn) {
      const { text, age } = v.countIn;
      const a = Math.max(0, 1 - age / 0.45);
      const sc = 1 + (1 - a) * 0.4;
      c.save();
      c.translate(L.cx, this.h * 0.45);
      c.scale(sc, sc);
      c.globalAlpha = a;
      c.textAlign = 'center';
      c.font = `${Math.round(84 * u)}px ${FONT}`;
      c.lineWidth = 8;
      c.strokeStyle = '#3a0a04';
      c.strokeText(text, 0, 0);
      c.fillStyle = text.endsWith('!') ? '#ffd23f' : '#fff';
      c.fillText(text, 0, 0);
      c.restore();
    }
    for (const b of this.banners) {
      b.life -= dt;
      const t = 1 - b.life / b.max;
      const pop = t < 0.15 ? t / 0.15 : 1;
      const a = b.life < 0.4 ? b.life / 0.4 : 1;
      c.save();
      c.translate(L.cx, this.h * 0.36);
      c.rotate(-0.06);
      c.scale(0.4 + pop * 0.6 + (this.reducedMotion ? 0 : Math.sin(t * 30) * 0.015), 0.4 + pop * 0.6);
      c.globalAlpha = Math.max(0, a);
      c.textAlign = 'center';
      c.font = `${Math.round(64 * u)}px ${FONT}`;
      c.lineWidth = 8;
      c.strokeStyle = '#2a0703';
      c.strokeText(b.text, 0, 0);
      const g = c.createLinearGradient(0, -50 * u, 0, 10 * u);
      g.addColorStop(0, '#fff6c8'); g.addColorStop(1, b.color);
      c.fillStyle = g;
      c.fillText(b.text, 0, 0);
      if (b.sub) {
        c.font = `${Math.round(34 * u)}px ${FONT}`;
        c.lineWidth = 6;
        c.strokeText(b.sub, 0, 42 * u);
        c.fillStyle = '#ff7a1a';
        c.fillText(b.sub, 0, 42 * u);
      }
      c.restore();
    }
    this.banners = this.banners.filter((b) => b.life > 0);
  }
}

function ellipse(c, x, y, rx, ry) {
  c.beginPath();
  c.ellipse(x, y, Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, Math.PI * 2);
}

/** Accorcia un testo con "…" perché stia in maxW pixel. */
function fit(c, text, maxW) {
  if (c.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && c.measureText(t + '…').width > maxW) t = t.slice(0, -1);
  return t + '…';
}

function vbar(c, x, y, w, h, value, color, label, blink) {
  c.fillStyle = 'rgba(0,0,0,0.5)';
  c.fillRect(x - 2, y - 2, w + 4, h + 4);
  c.fillStyle = 'rgba(255,255,255,0.08)';
  c.fillRect(x, y, w, h);
  const fh = h * Math.max(0, Math.min(1, value));
  const g = c.createLinearGradient(0, y + h, 0, y);
  g.addColorStop(0, color); g.addColorStop(1, '#ffffff');
  c.fillStyle = g;
  c.fillRect(x, y + h - fh, w, fh);
  c.save();
  c.translate(x + w / 2, y - 10);
  c.fillStyle = blink && Math.floor(performance.now() / 250) % 2 ? '#ffd23f' : 'rgba(255,230,210,0.75)';
  c.font = `14px ${FONT}`;
  c.textAlign = 'center';
  c.fillText(label, 0, 0);
  c.restore();
}

function hbar(c, x, y, w, h, value, color, label, u, blink) {
  c.fillStyle = 'rgba(0,0,0,0.55)';
  c.fillRect(x - 2, y - 2, w + 4, h + 4);
  c.fillStyle = 'rgba(255,255,255,0.08)';
  c.fillRect(x, y, w, h);
  c.fillStyle = color;
  c.fillRect(x, y, w * Math.max(0, Math.min(1, value)), h);
  c.fillStyle = blink && Math.floor(performance.now() / 250) % 2 ? '#ffd23f' : 'rgba(255,230,210,0.75)';
  c.font = `${Math.round(13 * u)}px ${FONT}`;
  c.textAlign = 'left';
  c.fillText(label, x, y + h + 14 * u);
}

/** Converte #rrggbb + alfa in rgba(). */
export function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
