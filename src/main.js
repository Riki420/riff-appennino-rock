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
  strings: {},
  songs: [],
  starting: false,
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
  const [cfg, strings] = await Promise.all([
    fetch('assets/data/gameplay_config.json').then((r) => r.json()),
    fetch('assets/data/ui_strings_it.json').then((r) => r.json()).catch(() => ({})),
  ]);
  state.cfg = cfg;
  state.strings = strings;
  state.settings = { ...state.cfg.defaults, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
  state.renderer = new Renderer($('#game'), strings);
  if (window.matchMedia('(min-width: 861px)').matches) $('#settings').open = true;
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
  document.body.classList.toggle('in-game', screen === 'play');
}

/** Il dispositivo principale è touch? */
const isTouch = () => window.matchMedia('(pointer: coarse)').matches;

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
    li.style.setProperty('--i', i);
    const best = JSON.parse(localStorage.getItem(bestKey(s.file, diff.id)) || 'null');
    li.innerHTML = `
      <div class="pick">${i + 1}</div>
      <div class="song-main"><span class="song-title"></span><span class="song-artist"></span></div>
      <div class="mini-eq" aria-hidden="true"><i></i><i></i><i></i></div>
      <div class="song-best">${best ? `${'★'.repeat(best.stars)}${'☆'.repeat(5 - best.stars)}<b>${best.score.toLocaleString('it-IT')}</b>` : '<span class="dim">mai suonata</span>'}</div>`;
    li.querySelector('.song-title').textContent = s.title;
    li.querySelector('.song-artist').textContent = s.artist + (s.extra ? ` · ${s.extra}` : '');
    li.addEventListener('click', () => {
      if (state.selected === i && !isTouch()) return startSong();
      state.selected = i;
      updateSelection();
    });
    ul.appendChild(li);
  });
  updateSelection();
}

/** Aggiorna evidenziazione e barra "Pronto a suonare" senza ricreare la lista. */
function updateSelection() {
  const items = document.querySelectorAll('#song-list li');
  items.forEach((li, i) => li.classList.toggle('selected', i === state.selected));
  const s = state.songs[state.selected];
  $('#selected-title').textContent = s ? `${s.title} — ${s.artist}` : '';
  items[state.selected]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function buildDifficulties() {
  const box = $('#difficulties');
  box.innerHTML = '';
  state.cfg.difficulties.forEach((d, i) => {
    const b = document.createElement('button');
    b.innerHTML = `<span class="ico">${d.icon || ''}</span>${d.name}<small>${d.lanes} corsie</small>`;
    b.className = i === state.diffIndex ? 'active' : '';
    b.addEventListener('click', () => { state.diffIndex = i; buildDifficulties(); renderSongList(); });
    box.appendChild(b);
  });
  const d = state.cfg.difficulties[state.diffIndex];
  const keys = state.cfg.key_labels[String(d.lanes)].join(' ');
  $('#keys-hint').textContent = isTouch()
    ? (state.strings.touch_hint || 'Tocca le corsie')
    : (state.strings.keys_hint || 'Tasti {keys}').replace('{keys}', keys);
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
      updateSelection();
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
  const phrases = state.strings.loading || ['Carico il brano…'];
  const bar = $('#loading-bar');
  const status = (text, frac) => { $('#loading-text').textContent = text; bar.style.width = `${Math.round(frac * 100)}%`; };
  status(phrases[Math.floor(Math.random() * phrases.length)], 0);
  const bytes = await download(song.url, (p) => status(`Carico il brano… ${Math.round(p * 100)}%`, p * 0.7));
  status('Decodifico l\'audio…', 0.75);
  const buffer = await state.audioCtx.decodeAudioData(bytes);
  status('Analizzo il ritmo e scrivo le note…', 0.85);
  const analysis = await analyzeInWorker(buffer);
  status('Pronti!', 1);
  const entry = { buffer, analysis };
  state.cache.set(song.file, entry);
  return entry;
}

async function startSong() {
  const song = state.songs[state.selected];
  if (!song || state.starting) return;
  state.starting = true;
  try {
    await runSong(song);
  } finally {
    state.starting = false;
  }
}

async function runSong(song) {
  state.audioCtx ||= new AudioContext({ latencyHint: 'interactive' });
  await state.audioCtx.resume();
  if (isTouch() && !document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
  $('#loading-title').textContent = song.title;
  $('#loading-bar').style.width = state.cache.has(song.file) ? '100%' : '0';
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
  const odBtn = $('#btn-overdrive');
  odBtn.className = 'hud-btn overdrive';
  state.game = new Game({
    cfg: state.cfg, strings: state.strings, audioCtx: state.audioCtx, buffer: data.buffer, notes,
    env: data.analysis.env, beats: data.analysis.beats,
    diff, song, settings: { ...state.settings }, renderer: state.renderer, touchSurface: $('#game'),
    onFinish: (r) => showResults(song, diff, r),
    onPauseChange: (p) => { $('#pause').hidden = !p; },
    onOverdriveState: ({ ready, active }) => {
      odBtn.classList.toggle('ready', ready);
      odBtn.classList.toggle('active', active);
    },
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
  const S = state.strings;
  const rank = (S.ranks || []).find((x) => r.stars >= x.min_stars);
  $('.results').classList.toggle('failed', r.failed);
  $('#res-head').textContent = r.failed ? (S.failed_title || 'Esibizione fallita!') : rank?.title || 'Brano completato!';
  $('#res-line').textContent = r.failed ? (S.failed_line || '') : rank?.line || '';
  const badge = $('#res-badge');
  badge.hidden = !isBest;
  badge.textContent = S.new_record || 'Nuovo record!';
  $('#res-song').textContent = `${song.title} — ${song.artist} · ${diff.name}`;
  const stars = $('#res-stars');
  stars.innerHTML = r.failed ? '' : Array.from({ length: 5 }, (_, i) =>
    `<span class="${i < r.stars ? 'on' : ''}" style="animation-delay:${0.25 + i * 0.18}s">★</span>`).join('');
  countUp($('#res-score'), r.score, 1100);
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

/** Anima un numero da 0 a `to` in `ms` millisecondi. */
function countUp(el, to, ms) {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const t0 = performance.now();
  const step = (now) => {
    const k = reduce ? 1 : Math.min(1, (now - t0) / ms);
    el.textContent = Math.round(to * (1 - Math.pow(1 - k, 3))).toLocaleString('it-IT');
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function backToMenu() {
  if (state.game) { state.game.quit(); state.game = null; }
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  $('#pause').hidden = true;
  renderSongList();
  show('menu');
}

$('#btn-play').addEventListener('click', () => startSong());
$('#btn-resume').addEventListener('click', () => state.game?.resume());
$('#btn-pause').addEventListener('click', () => state.game?.togglePause());
$('#btn-overdrive').addEventListener('pointerdown', (e) => { e.preventDefault(); state.game?.tryOverdrive(); });
window.addEventListener('blur', () => state.game?.pause());
document.addEventListener('visibilitychange', () => { if (document.hidden) state.game?.pause(); });
$('#btn-restart').addEventListener('click', () => { state.game?.quit(); state.game = null; $('#pause').hidden = true; startSong(); });
$('#btn-quit').addEventListener('click', backToMenu);
$('#btn-again').addEventListener('click', () => startSong());
$('#btn-menu').addEventListener('click', backToMenu);

// con ?debug nell'indirizzo lo stato è ispezionabile dalla console (test e autoplay)
if (new URLSearchParams(location.search).has('debug')) window.riff = state;

init();
