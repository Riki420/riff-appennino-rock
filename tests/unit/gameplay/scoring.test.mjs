import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { judge, comboMultiplier, starsFor, createScore, registerHit, registerMiss, activateOverdrive, tickOverdrive, totalMultiplier } from '../../../src/gameplay/scoring.js';

const cfg = JSON.parse(fs.readFileSync(new URL('../../../assets/data/gameplay_config.json', import.meta.url)));
const J = [...cfg.judgements].sort((a, b) => a.window - b.window);

test('judge sceglie la finestra più stretta che contiene lo scarto', () => {
  assert.equal(judge(0, J).id, 'perfect');
  assert.equal(judge(-J[0].window, J).id, 'perfect');
  assert.equal(judge(J[0].window + 0.001, J).id, 'great');
  assert.equal(judge(J[2].window + 0.001, J), null);
});

test('il moltiplicatore cresce ogni N note e si ferma al massimo', () => {
  const n = cfg.combo.notes_per_multiplier;
  assert.equal(comboMultiplier(0, cfg), 1);
  assert.equal(comboMultiplier(n, cfg), 2);
  assert.equal(comboMultiplier(n * 100, cfg), cfg.combo.max_multiplier);
});

test('stelle da accuratezza', () => {
  assert.equal(starsFor(0, cfg.star_thresholds), 1);
  assert.equal(starsFor(1, cfg.star_thresholds), 5);
});

test('colpo e mancata aggiornano combo ed energia', () => {
  const s = createScore(cfg);
  registerHit(s, J[0], cfg);
  assert.equal(s.combo, 1);
  assert.equal(s.score, J[0].points);
  registerMiss(s, cfg);
  assert.equal(s.combo, 0);
  assert.equal(s.counts.miss, 1);
  assert.ok(s.energy < cfg.energy.start + J[0].energy);
});

test('overdrive: si attiva solo sopra soglia, raddoppia e si esaurisce', () => {
  const s = createScore(cfg);
  assert.equal(activateOverdrive(s, cfg), false);
  s.overdrive = cfg.overdrive.min_to_activate;
  assert.equal(activateOverdrive(s, cfg), true);
  assert.equal(totalMultiplier(s, cfg), cfg.overdrive.multiplier);
  tickOverdrive(s, 1000, cfg);
  assert.equal(s.overdriveActive, false);
});
