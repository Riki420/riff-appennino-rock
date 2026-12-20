/**
 * Disegno su canvas: tastiera in prospettiva, note, effetti e HUD.
 * Riceve uno "snapshot" della partita e non modifica lo stato di gioco.
 */

const FAR_SCALE_K = 3.2; // curvatura della prospettiva (estetica, non gameplay)

export class Renderer {
  /** @param {HTMLCanvasElement} canvas */
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.particles = [];
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = this.w * dpr;
    this.canvas.height = this.h * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /** Geometria della tastiera per n corsie. */
  layout(lanes) {
    const laneW = Math.min(120, (this.w * 0.62) / lanes, (this.h * 0.75) / lanes);
    return {
      cx: this.w / 2,
      strikeY: this.h * 0.84,
      horizonY: this.h * 0.1,
      laneW,
      lanes,
    };
  }

  /** Scala prospettica per profondità z (0 = linea di colpo, 1 = orizzonte). */
  scale(z) { return 1 / (1 + Math.max(-0.2, z) * FAR_SCALE_K); }

  /** Proietta (posizione corsia continua, profondità) in pixel. */
  project(L, lanePos, z) {
    const s = this.scale(z);
    const s1 = this.scale(1);
    const y = L.strikeY - (L.strikeY - L.horizonY) * (1 - s) / (1 - s1);
    const x = L.cx + (lanePos - L.lanes / 2) * L.laneW * s;
    return { x, y, s };
  }

  /** Aggiunge un'esplosione di particelle sulla corsia. */
  burst(L, lane, color, big) {
    const p = this.project(L, lane + 0.5, 0);
    const n = big ? 22 : 12;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI - Math.PI;
      const v = 120 + Math.random() * (big ? 420 : 260);
      this.particles.push({ x: p.x, y: p.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.5 + Math.random() * 0.3, max: 0.8, color });
    }
  }

  /**
   * Disegna un frame.
   * @param {object} v snapshot: {now, dt, lanes, colors, labels, notes, lookahead, pressed, holding,
   *   laneFlash, score, title, artist, progress, judgement, overdriveActive, countdown}
   */
  draw(v) {
    const c = this.ctx;
    const L = this.layout(v.lanes);
    const od = v.score.overdriveActive;

    // sfondo
    const bg = c.createLinearGradient(0, 0, 0, this.h);
    bg.addColorStop(0, od ? '#1d0b33' : '#0a0618');
    bg.addColorStop(1, od ? '#3a1250' : '#1a0b2a');
    c.fillStyle = bg;
    c.fillRect(0, 0, this.w, this.h);
    this.drawBackdrop(c, v);

    // tastiera
    const tl = this.project(L, 0, 1), tr = this.project(L, v.lanes, 1);
    const bl = this.project(L, 0, -0.08), br = this.project(L, v.lanes, -0.08);
    const hw = c.createLinearGradient(0, tl.y, 0, bl.y);
    hw.addColorStop(0, 'rgba(20,14,40,0.2)');
    hw.addColorStop(1, od ? 'rgba(80,40,140,0.85)' : 'rgba(30,22,60,0.92)');
    c.fillStyle = hw;
    c.beginPath(); c.moveTo(tl.x, tl.y); c.lineTo(tr.x, tr.y); c.lineTo(br.x, br.y); c.lineTo(bl.x, bl.y); c.closePath(); c.fill();

    // linee sul battito della canzone (aiutano a sentire il tempo)
    this.drawBeatLines(c, L, v);

    // separatori corsie e illuminazione corsia premuta
    for (let i = 0; i < v.lanes; i++) {
      if (v.pressed[i] || v.laneFlash[i] > 0) {
        const a = this.project(L, i, 1), b = this.project(L, i + 1, 1);
        const d = this.project(L, i, 0), e = this.project(L, i + 1, 0);
        const g = c.createLinearGradient(0, a.y, 0, d.y);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(1, hexA(v.colors[i], 0.18 + 0.3 * Math.max(0, v.laneFlash[i])));
        c.fillStyle = g;
        c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.lineTo(e.x, e.y); c.lineTo(d.x, d.y); c.closePath(); c.fill();
      }
    }
    c.strokeStyle = 'rgba(255,255,255,0.18)';
    for (let i = 0; i <= v.lanes; i++) {
      const a = this.project(L, i, 1), b = this.project(L, i, -0.08);
      c.lineWidth = i === 0 || i === v.lanes ? 3 : 1;
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    }

    // linea di colpo + pulsanti
    const sl = this.project(L, 0, 0), sr = this.project(L, v.lanes, 0);
    c.strokeStyle = od ? '#d8a8ff' : 'rgba(255,255,255,0.7)';
    c.lineWidth = 3;
    c.beginPath(); c.moveTo(sl.x - 6, sl.y); c.lineTo(sr.x + 6, sr.y); c.stroke();
    for (let i = 0; i < v.lanes; i++) {
      const p = this.project(L, i + 0.5, 0);
      const r = L.laneW * 0.36;
      c.lineWidth = 4;
      c.strokeStyle = v.colors[i];
      c.fillStyle = v.pressed[i] ? hexA(v.colors[i], 0.7) : 'rgba(10,6,24,0.85)';
      ellipse(c, p.x, p.y, r, r * 0.42);
      c.fill(); c.stroke();
      c.fillStyle = v.pressed[i] ? '#10061c' : 'rgba(255,255,255,0.75)';
      c.font = `bold ${Math.round(r * 0.55)}px system-ui, sans-serif`;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(v.labels[i] ?? '', p.x, p.y + 1);
    }

    // note (dalla più lontana alla più vicina)
    const visible = [];
    for (let i = v.firstNote; i < v.notes.length; i++) {
      const n = v.notes[i];
      if (n.t - v.now > v.lookahead) break;
      if (n.t + n.len < v.now - 0.25) continue;
      visible.push(n);
    }
    for (let i = visible.length - 1; i >= 0; i--) this.drawNote(c, L, v, visible[i]);

    // particelle
    for (const p of this.particles) {
      p.life -= v.dt; p.x += p.vx * v.dt; p.y += p.vy * v.dt; p.vy += 900 * v.dt;
      c.globalAlpha = Math.max(0, p.life / p.max);
      c.fillStyle = p.color;
      c.fillRect(p.x - 2, p.y - 2, 4, 4);
    }
    c.globalAlpha = 1;
    this.particles = this.particles.filter((p) => p.life > 0);

    this.drawHud(c, L, v);
  }

  /** Linee orizzontali sui battiti; se il battito non è noto, ogni 0,5 s. */
  drawBeatLines(c, L, v) {
    const times = [];
    if (v.beats && v.beats.length > 1) {
      let lo = 0, hi = v.beats.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (v.beats[m] < v.now) lo = m + 1; else hi = m; }
      for (let i = lo; i < v.beats.length && v.beats[i] < v.now + v.lookahead; i++) times.push([v.beats[i], i % 4 === 0]);
    } else {
      for (let t = Math.ceil(v.now / 0.5) * 0.5; t < v.now + v.lookahead; t += 0.5) times.push([t, false]);
    }
    for (const [t, strong] of times) {
      const z = (t - v.now) / v.lookahead;
      const a = this.project(L, 0, z), b = this.project(L, v.lanes, z);
      c.strokeStyle = strong ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.09)';
      c.lineWidth = (strong ? 3 : 1.5) * a.s;
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
    }
  }

  drawBackdrop(c, v) {
    // "montagne" stilizzate all'orizzonte che pulsano col ritmo
    const pulse = v.pulse || 0;
    c.fillStyle = `rgba(120,60,200,${0.18 + pulse * 0.25})`;
    c.beginPath();
    c.moveTo(0, this.h * 0.32);
    const peaks = 9;
    for (let i = 0; i <= peaks; i++) {
      const x = (i / peaks) * this.w;
      const y = this.h * (0.16 + 0.1 * Math.abs(Math.sin(i * 1.7)));
      c.lineTo(x, y);
    }
    c.lineTo(this.w, this.h * 0.32);
    c.closePath();
    c.fill();
  }

  drawNote(c, L, v, n) {
    const color = v.colors[n.lane];
    const z0 = Math.max(0, (n.t - v.now) / v.lookahead);
    // coda della nota tenuta
    if (n.len > 0 && !n.missed) {
      const z1 = Math.min(1, (n.t + n.len - v.now) / v.lookahead);
      if (z1 > z0) {
        const held = v.holding[n.lane] === n;
        const tw = held ? 0.16 : 0.11;
        const a = this.project(L, n.lane + 0.5 - tw, z0), b = this.project(L, n.lane + 0.5 + tw, z0);
        const d = this.project(L, n.lane + 0.5 - tw, z1), e = this.project(L, n.lane + 0.5 + tw, z1);
        c.fillStyle = hexA(color, held ? 0.95 : n.hit ? 0.35 : 0.7);
        c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.lineTo(e.x, e.y); c.lineTo(d.x, d.y); c.closePath(); c.fill();
      }
    }
    if (n.hit) return;
    const z = (n.t - v.now) / v.lookahead;
    const p = this.project(L, n.lane + 0.5, z);
    const r = L.laneW * 0.34 * p.s;
    const fade = n.missed ? 0.3 : 1;
    c.globalAlpha = fade;
    c.fillStyle = 'rgba(0,0,0,0.45)';
    ellipse(c, p.x, p.y + r * 0.18, r, r * 0.45); c.fill();
    c.fillStyle = v.score.overdriveActive ? '#e6ccff' : color;
    ellipse(c, p.x, p.y, r, r * 0.45); c.fill();
    c.fillStyle = 'rgba(255,255,255,0.85)';
    ellipse(c, p.x, p.y - r * 0.08, r * 0.45, r * 0.16); c.fill();
    c.globalAlpha = 1;
  }

  drawHud(c, L, v) {
    const s = v.score;
    c.textBaseline = 'alphabetic';
    // titolo
    c.textAlign = 'left';
    c.fillStyle = '#fff';
    c.font = 'bold 20px system-ui, sans-serif';
    c.fillText(v.title, 24, 36);
    c.fillStyle = 'rgba(255,255,255,0.6)';
    c.font = '15px system-ui, sans-serif';
    c.fillText(`${v.artist}  ·  ${v.difficultyName}`, 24, 58);

    // punteggio
    c.textAlign = 'right';
    c.fillStyle = '#fff';
    c.font = 'bold 34px system-ui, sans-serif';
    c.fillText(Math.floor(s.score).toLocaleString('it-IT'), this.w - 24, 44);
    c.font = 'bold 18px system-ui, sans-serif';
    c.fillStyle = s.overdriveActive ? '#d8a8ff' : '#fff27a';
    c.fillText(`x${v.multiplier}`, this.w - 24, 70);
    if (s.combo > 1) {
      c.fillStyle = 'rgba(255,255,255,0.8)';
      c.fillText(`${s.combo} combo`, this.w - 24, 94);
    }

    // barra avanzamento
    c.fillStyle = 'rgba(255,255,255,0.12)';
    c.fillRect(0, 0, this.w, 4);
    c.fillStyle = '#ff3caa';
    c.fillRect(0, 0, this.w * Math.max(0, Math.min(1, v.progress)), 4);

    // energia (verticale a sinistra della tastiera) e overdrive (a destra)
    const sl = this.project(L, 0, 0), sr = this.project(L, v.lanes, 0);
    const barH = this.h * 0.36, barW = 14, by = sl.y - barH;
    meter(c, sl.x - 46, by, barW, barH, s.energy, s.energy < 0.25 ? '#ff5a5a' : s.energy < 0.5 ? '#ffb52e' : '#7affc1', 'ENERGIA');
    meter(c, sr.x + 32, by, barW, barH, s.overdrive, s.overdriveActive ? '#ffffff' : '#9b6bff',
      s.overdrive >= v.overdriveMin && !s.overdriveActive ? 'SPAZIO!' : 'OVERDRIVE');

    // giudizio
    if (v.judgement && v.judgement.age < 0.6) {
      const a = 1 - v.judgement.age / 0.6;
      c.globalAlpha = a;
      c.textAlign = 'center';
      c.font = `bold ${Math.round(30 + 8 * a)}px system-ui, sans-serif`;
      c.fillStyle = v.judgement.color;
      c.fillText(v.judgement.label, L.cx, L.strikeY - L.laneW * 1.6);
      c.globalAlpha = 1;
    }

    // conto alla rovescia
    if (v.countdown > 0) {
      c.textAlign = 'center';
      c.fillStyle = '#fff';
      c.font = 'bold 72px system-ui, sans-serif';
      c.fillText(String(Math.ceil(v.countdown)), L.cx, this.h * 0.45);
    }
  }
}

function ellipse(c, x, y, rx, ry) {
  c.beginPath();
  c.ellipse(x, y, Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, Math.PI * 2);
}

function meter(c, x, y, w, h, value, color, label) {
  c.fillStyle = 'rgba(255,255,255,0.1)';
  c.fillRect(x, y, w, h);
  c.fillStyle = color;
  const fh = h * Math.max(0, Math.min(1, value));
  c.fillRect(x, y + h - fh, w, fh);
  c.strokeStyle = 'rgba(255,255,255,0.35)';
  c.lineWidth = 1;
  c.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  c.save();
  c.translate(x + w / 2, y - 10);
  c.fillStyle = 'rgba(255,255,255,0.7)';
  c.font = 'bold 11px system-ui, sans-serif';
  c.textAlign = 'center';
  c.fillText(label, 0, 0);
  c.restore();
}

/** Converte #rrggbb + alfa in rgba(). */
export function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
