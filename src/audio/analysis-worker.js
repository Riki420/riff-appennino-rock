/**
 * Web Worker: esegue l'analisi audio fuori dal thread principale.
 * Riceve {samples: Float32Array, sampleRate, opts}, risponde con il risultato di analyzeSong.
 */
import { analyzeSong } from './analysis.js';

self.onmessage = (e) => {
  const { samples, sampleRate, opts } = e.data;
  try {
    self.postMessage({ ok: true, result: analyzeSong(samples, sampleRate, opts) });
  } catch (err) {
    self.postMessage({ ok: false, error: String(err) });
  }
};
