/**
 * Server locale senza dipendenze.
 *  - serve i file del gioco dalla radice della repo
 *  - /api/songs  -> elenco dei brani nella cartella Music
 *  - /music/<file> -> il file audio
 * Cartella musica: variabile MUSIC_DIR, altrimenti ../Music accanto alla repo.
 * Uso: node tools/server.mjs [porta] [--static]
 * Con --static non espone /api né /music: si comporta come GitHub Pages.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MUSIC = path.resolve(process.env.MUSIC_DIR || path.join(ROOT, '..', 'Music'));
const PORT = Number(process.argv.slice(2).find((a) => /^\d+$/.test(a)) || process.env.PORT || 5173);
const STATIC = process.argv.includes('--static');
const AUDIO_EXT = new Set(['.mp3', '.ogg', '.wav', '.m4a', '.flac', '.opus']);
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.m4a': 'audio/mp4',
  '.flac': 'audio/flac', '.opus': 'audio/ogg',
};

/** Risolve un percorso dentro `base`, o null se esce dalla cartella. */
function safeJoin(base, rel) {
  const p = path.resolve(base, '.' + path.sep + rel);
  return p === base || p.startsWith(base + path.sep) ? p : null;
}

function sendFile(req, res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('Non trovato'); }
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const range = req.headers.range && /bytes=(\d*)-(\d*)/.exec(req.headers.range);
    if (range) {
      const start = range[1] ? Number(range[1]) : 0;
      const end = range[2] ? Number(range[2]) : st.size - 1;
      res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${st.size}`,
        'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 });
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  let url;
  try { url = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
  catch { res.writeHead(400); return res.end(); }

  if (!STATIC && url === '/api/songs') {
    fs.readdir(MUSIC, (err, files) => {
      const list = err ? [] : files.filter((f) => AUDIO_EXT.has(path.extname(f).toLowerCase())).sort((a, b) => a.localeCompare(b, 'it'));
      res.writeHead(200, { 'Content-Type': MIME['.json'] });
      res.end(JSON.stringify({ folder: MUSIC, songs: list }));
    });
    return;
  }
  if (!STATIC && url.startsWith('/music/')) {
    const f = safeJoin(MUSIC, url.slice(7));
    return f ? sendFile(req, res, f) : (res.writeHead(403), res.end());
  }
  const rel = url === '/' ? 'index.html' : url.slice(1);
  if (rel.split('/')[0].startsWith('.')) { res.writeHead(403); return res.end(); }
  const f = safeJoin(ROOT, rel);
  return f ? sendFile(req, res, f) : (res.writeHead(403), res.end());
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Gioco pronto: http://localhost:${PORT}`);
  console.log(`Cartella musica: ${MUSIC}`);
});
