import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { generateChart, selectOnsets, centroid } from '../../../src/gameplay/chart.js';

const cfg = JSON.parse(fs.readFileSync(new URL('../../../assets/data/gameplay_config.json', import.meta.url)));

/** Onset sintetici deterministici: uno ogni 0.1 s, profilo che ruota sulle bande. */
function fakeAnalysis(count = 300) {
  const onsets = [];
  for (let i = 0; i < count; i++) {
    const profile = [0, 0, 0, 0, 0];
    profile[i % 5] = 1;
    onsets.push({ t: 1 + i * 0.1, strength: 1 + ((i * 37) % 17) / 10, profile });
  }
  return { onsets, env: { step: 0.05, values: new Array(1000).fill(0.5) } };
}

test('centroide: grave 0, acuto 1', () => {
  assert.equal(centroid([1, 0, 0, 0, 0]), 0);
  assert.equal(centroid([0, 0, 0, 0, 1]), 1);
});

for (const d of cfg.difficulties) {
  test(`spartito ${d.id}: corsie valide, distanza minima rispettata, deterministico`, () => {
    const a = fakeAnalysis();
    const notes = generateChart(a, d);
    assert.ok(notes.length > 0);
    for (const n of notes) assert.ok(n.lane >= 0 && n.lane < d.lanes);
    const times = [...new Set(notes.map((n) => n.t))];
    for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= d.min_gap - 1e-9);
    assert.deepEqual(generateChart(a, d), notes);
  });
}

test('le difficoltà più alte hanno più note', () => {
  const a = fakeAnalysis();
  const counts = cfg.difficulties.map((d) => generateChart(a, d).length);
  for (let i = 1; i < counts.length; i++) assert.ok(counts[i] >= counts[i - 1], counts.join(','));
});

test('nessun onset, nessuna nota', () => {
  assert.deepEqual(selectOnsets([], cfg.difficulties[0]), []);
  assert.deepEqual(generateChart({ onsets: [], env: { step: 0.05, values: [] } }, cfg.difficulties[0]), []);
});
