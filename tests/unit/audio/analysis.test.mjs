import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSong } from '../../../src/audio/analysis.js';

/** Clic sintetici (sinusoide smorzata con rumore deterministico) ai tempi dati. */
function clicks(times, sr, seconds) {
  const s = new Float32Array(Math.round(sr * seconds));
  for (const b of times) {
    const start = Math.round(b * sr);
    for (let i = 0; i < 1500 && start + i < s.length; i++) s[start + i] += (Math.sin(i * 0.3) + 0.5 * Math.sin(i * 1.7)) * Math.exp(-i / 300);
  }
  return s;
}
import { parseSongName } from '../../../src/ui/song-name.js';

test('trova i colpi di un clic regolare', () => {
  const sr = 22050, beats = [0.5, 1.0, 1.5, 2.0, 2.5];
  const s = new Float32Array(sr * 3);
  for (const b of beats) {
    const start = Math.round(b * sr);
    for (let i = 0; i < 800; i++) s[start + i] = Math.sin(i * 0.3) * Math.exp(-i / 200);
  }
  const { onsets } = analyzeSong(s, sr);
  for (const b of beats) assert.ok(onsets.some((o) => Math.abs(o.t - b) < 0.004), `colpo a ${b}s non trovato con precisione di 4 ms: ${onsets.map((o) => o.t.toFixed(4))}`);
  assert.ok(onsets.length <= beats.length + 2, `troppi onset: ${onsets.length}`);
});

test('il silenzio non produce note', () => {
  assert.equal(analyzeSong(new Float32Array(22050 * 2), 22050).onsets.length, 0);
});

test('nomi dei brani', () => {
  assert.deepEqual(parseSongName('Fermio - Montefredente (Video ufficiale).mp3'), { artist: 'Fermio', title: 'Montefredente', extra: '' });
  const p = parseSongName('Lana Punk ＂Vaccarana＂ sala prove......mp3');
  assert.equal(p.artist, 'Lana Punk'); assert.equal(p.title, 'Vaccarana'); assert.equal(p.extra, 'sala prove');
  assert.equal(parseSongName('Hei fratello.mp3').title, 'Hei fratello');
});

test('battito: riconosce 120 BPM e i battiti cadono sui clic', () => {
  const sr = 22050, period = 0.5;
  const times = Array.from({ length: 40 }, (_, i) => 0.3 + i * period);
  const { bpm, beats, onsets } = analyzeSong(clicks(times, sr, 21), sr);
  assert.ok(Math.abs(bpm - 120) < 3, `bpm stimato ${bpm}`);
  const inner = beats.filter((b) => b > 2 && b < 18);
  assert.ok(inner.length >= 25, `pochi battiti: ${inner.length}`);
  for (const b of inner) assert.ok(times.some((t) => Math.abs(t - b) < 0.005), `battito fuori tempo a ${b}`);
  const onClicks = onsets.filter((o) => times.some((t) => Math.abs(t - o.t) < 0.005) && o.t > 2 && o.t < 18);
  assert.ok(onClicks.length >= 25 && onClicks.every((o) => o.grid === 1), 'i clic dovrebbero cadere sul battito');
});
