/**
 * Punto d'ingresso: carica config ed elenco brani, gestisce i menu
 * (scelta brano/difficoltà, impostazioni, pausa, risultati) e avvia le partite.
 */
import { generateChart } from './gameplay/chart.js';
import { Game } from './gameplay/game.js';
import { Renderer } from './render/renderer.js';
import { parseSongName } from './ui/song-name.js';

const $ = (sel) => document.querySelector(sel);
const SETTINGS_KEY = 'riff.settings';
const bestKey = (file, diff) => `riff.best.${diff}.${file}`;

const state = {
  cfg: null,
  songs: [],
  selected: 0,
  diffIndex: 1,
  settings: null,
  audioCtx: null,
  cache: new Map(), // file -> {buffer, analysis}
  game: null,
  renderer: null,
  screen: 'menu',
};

async function init() {
  state.cfg = await (await fetch('assets/data/gameplay_config.json')).json();
  state.settings = { ...state.cfg.defaults, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
  state.renderer = new Renderer($('#game'));
  state.songs = await loadSongList();
  buildDifficulties();
  buildSettings();
  renderSongList();
  window.addEventListener('keydown', menuKeys);
}

/**
 * Elenco dei brani. Con il server locale (tools/server.mjs) legge la cartella Music
 * in tempo reale; come sito statico (GitHub Pages) legge songs/songs.json,
 * generato da tools/build-songs.mjs.
 * @returns {Promise<{file:string, url:string, artist:string, title:string, extra:string}[]>}
 */
async function loadSongList() {
  try {
    const res = await fetch('api/songs');
    if (res.ok && (res.headers.get('content-type') || '').includes('json')) {
      const data = await res.json();
      $('#music-folder').textContent = 'Cartella: ' + data.folder;
      return data.songs.map((file) => ({ file, url: 'music/' + encodeURIComponent(file), ...parseSongName(file) }));
    }
  } catch { /* nessun server locale: modalità statica */ }
  try {
    const data = await (await fetch('songs/songs.json')).json();
    $('#music-folder').textContent = `${data.songs.length} brani`;
    return data.songs.map((s) => ({ file: s.file, url: s.url, ...parseSongName(s.file) }));
  } catch {
    return [];
  }
}

function show(screen) {
  state.screen = screen;
  for (const el of document.querySelectorAll('.screen')) el.hidden = el.id !== screen;
}

/* ---------- menu ---------- */

function renderSongList() {
  const ul = $('#song-list');
  ul.innerHTML = '';
  if (state.songs.length === 0) {
    ul.innerHTML = '<li class="empty">Nessun brano trovato. Metti file .mp3 nella cartella Music e ricarica.</li>';
    return;
  }
  const diff = state.cfg.difficulties[state.diffIndex];
  state.songs.forEach((s, i) => {
    const li = document.createElement('li');
    li.className = i === state.selected ? 'selected' : '';
    const best = JSON.parse(localStorage.getItem(bestKey(s.file, diff.id)) || 'null');
    li.innerHTML = `
      <div class="song-main"><span class="song-title"></span><span class="song-artist"></span></div>
      <div class="song-best">${best ? `${'★'.repeat(best.stars)}${'☆'.repeat(5 - best.stars)} <b>${best.score.toLocaleString('it-IT')}</b>` : '<span class="dim">mai giocato</span>'}</div>`;
    li.querySelector('.song-title').textContent = s.title;
    li.querySelector('.song-artist').textContent = s.artist + (s.extra ? ` · ${s.extra}` : '');
    li.addEventListener('click', () => { state.selected = i; renderSongList(); });
    li.addEventListener('dblclick', () => startSong());
    ul.appendChild(li);
  });
  ul.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
}

function buildDifficulties() {
  const box = $('#difficulties');
  box.innerHTML = '';
  state.cfg.difficulties.forEach((d, i) => {
    const b = document.createElement('button');
    b.textContent = `${d.name} · ${d.lanes} corsie`;
    b.className = i === state.diffIndex ? 'active' : '';
    b.addEventListener('click', () => { state.diffIndex = i; buildDifficulties(); renderSongList(); });
    box.appendChild(b);
  });
  const d = state.cfg.difficulties[state.diffIndex];
  $('#keys-hint').textContent = `Tasti: ${state.cfg.key_labels[String(d.lanes)].join(' ')}  ·  Spazio = Overdrive  ·  Esc = pausa`;
}

function buildSettings() {
  const s = state.settings;
  const bind = (id, key, fmt, parse = Number) => {
    const input = $(id), out = $(id + '-val');
    const upd = () => { out && (out.textContent = fmt(s[key])); };
    if (input.type === 'checkbox') input.checked = s[key]; else input.value = s[key];
    upd();
    input.addEventListener('input', () => {
      s[key] = input.type === 'checkbox' ? input.checked : parse(input.value);
      upd();
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
    });
  };
  bind('#set-speed', 'speed', (v) => `${v.toFixed(2)}×`);
  bind('#set-offset', 'offset_ms', (v) => `${v > 0 ? '+' : ''}${v} ms`);
  bind('#set-volume', 'volume', (v) => `${Math.round(v * 100)}%`);
  bind('#set-nofail', 'no_fail', () => '');
}

function menuKeys(e) {
  if (state.screen === 'menu') {
    if (e.code === 'ArrowDown' || e.code === 'ArrowUp') {
      e.preventDefault();
      state.selected = (state.selected + (e.code === 'ArrowDown' ? 1 : -1) + state.songs.length) % state.songs.length;
      renderSongList();
    } else if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
      const n = state.cfg.difficulties.length;
      state.diffIndex = (state.diffIndex + (e.code === 'ArrowRight' ? 1 : -1) + n) % n;
      buildDifficulties(); renderSongList();
    } else if (e.code === 'Enter') {
      startSong();
    }
  } else if (state.screen === 'results' && (e.code === 'Enter' || e.code === 'Escape')) {
    backToMenu();
  }
}

/* ---------- caricamento ---------- */

function analyzeInWorker(buffer) {
  const len = buffer.length;
  const mono = new Float32Array(len);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < len; i++) mono[i] += d[i] / buffer.numberOfChannels;
  }
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./audio/analysis-worker.js', import.meta.url), { type: 'module' });
    w.onmessage = (e) => { w.terminate(); e.data.ok ? resolve(e.data.result) : reject(new Error(e.data.error)); };
    w.onerror = (e) => { w.terminate(); reject(e); };
    w.postMessage({ samples: mono, sampleRate: buffer.sampleRate, opts: state.cfg.analysis }, [mono.buffer]);
  });
}

/**
 * Scarica un file mostrando l'avanzamento (se il server indica la dimensione).
 * @param {string} url
 * @param {(fraction:number)=>void} onProgress
 * @returns {Promise<ArrayBuffer>}
 */
async function download(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Impossibile caricare il file (${res.status})`);
  const total = Number(res.headers.get('content-length')) || 0;
  if (!total || !res.body) return res.arrayBuffer();
  const reader = res.body.getReader();
  const out = new Uint8Array(total);
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (got + value.length > out.length) return new Blob([out.subarray(0, got), value, ...(await drain(reader))]).arrayBuffer();
    out.set(value, got);
    got += value.length;
    onProgress(got / total);
  }
  return out.buffer.slice(0, got);
}

/** Legge il resto di uno stream (caso raro: dimensione dichiarata sbagliata). */
async function drain(reader) {
  const parts = [];
  for (;;) { const { done, value } = await reader.read(); if (done) return parts; parts.push(value); }
}

async function loadSong(song) {
  if (state.cache.has(song.file)) return state.cache.get(song.file);
  $('#loading-text').textContent = 'Carico il brano…';
  const bytes = await download(song.url, (p) => {
    $('#loading-text').textContent = `Carico il brano… ${Math.round(p * 100)}%`;
  });
  $('#loading-text').textContent = 'Decodifico l\'audio…';
  const buffer = await state.audioCtx.decodeAudioData(bytes);
  $('#loading-text').textContent = 'Analizzo il ritmo e creo le note…';
  const analysis = await analyzeInWorker(buffer);
  const entry = { buffer, analysis };
  state.cache.set(song.file, entry);
  return entry;
}

async function startSong() {
  const song = state.songs[state.selected];
  if (!song) return;
  state.audioCtx ||= new AudioContext({ latencyHint: 'interactive' });
  await state.audioCtx.resume();
  $('#loading-title').textContent = song.title;
  show('loading');
  let data;
  try {
    data = await loadSong(song);
  } catch (err) {
    alert('Errore: ' + err.message);
    show('menu');
    return;
  }
  const diff = state.cfg.difficulties[state.diffIndex];
  const notes = generateChart(data.analysis, diff, state.cfg.grid_bonus);
  if (notes.length === 0) {
    alert('In questo brano non ho trovato note da suonare.');
    show('menu');
    return;
  }
  show('play');
  state.game = new Game({
    cfg: state.cfg, audioCtx: state.audioCtx, buffer: data.buffer, notes, env: data.analysis.env, beats: data.analysis.beats,
    diff, song, settings: { ...state.settings }, renderer: state.renderer,
    onFinish: (r) => showResults(song, diff, r),
    onPauseChange: (p) => { $('#pause').hidden = !p; },
  });
  state.game.start();
}

/* ---------- pausa / risultati ---------- */

function showResults(song, diff, r) {
  state.game = null;
  $('#pause').hidden = true;
  const key = bestKey(song.file, diff.id);
  const prev = JSON.parse(localStorage.getItem(key) || 'null');
  const isBest = !r.failed && (!prev || r.score > prev.score);
  if (isBest) localStorage.setItem(key, JSON.stringify({ score: r.score, stars: r.stars, accuracy: r.accuracy }));
  $('#res-head').textContent = r.failed ? 'Esibizione fallita!' : isBest ? 'Nuovo record!' : 'Brano completato!';
  $('#res-song').textContent = `${song.title} — ${song.artist} · ${diff.name}`;
  $('#res-stars').textContent = r.failed ? '' : '★'.repeat(r.stars) + '☆'.repeat(5 - r.stars);
  $('#res-score').textContent = r.score.toLocaleString('it-IT');
  const hit = r.counts.perfect + r.counts.great + r.counts.good;
  $('#res-stats').innerHTML = `
    <div><span>Precisione</span><b>${(r.accuracy * 100).toFixed(1)}%</b></div>
    <div><span>Note prese</span><b>${hit} / ${r.total}</b></div>
    <div><span>Combo massima</span><b>${r.maxCombo}</b></div>
    <div><span>Perfetto</span><b>${r.counts.perfect}</b></div>
    <div><span>Ottimo</span><b>${r.counts.great}</b></div>
    <div><span>Buono</span><b>${r.counts.good}</b></div>
    <div><span>Mancate</span><b>${r.counts.miss}</b></div>`;
  show('results');
}

function backToMenu() {
  if (state.game) { state.game.quit(); state.game = null; }
  $('#pause').hidden = true;
  renderSongList();
  show('menu');
}

$('#btn-play').addEventListener('click', () => startSong());
$('#btn-resume').addEventListener('click', () => state.game?.resume());
$('#btn-restart').addEventListener('click', () => { state.game?.quit(); state.game = null; $('#pause').hidden = true; startSong(); });
$('#btn-quit').addEventListener('click', backToMenu);
$('#btn-again').addEventListener('click', () => startSong());
$('#btn-menu').addEventListener('click', backToMenu);

init();
