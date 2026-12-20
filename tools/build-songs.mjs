/**
 * Copia i brani da ../Music (o MUSIC_DIR) in songs/ con nomi file semplici
 * e scrive songs/songs.json: è l'elenco che il gioco legge quando gira come
 * sito statico (GitHub Pages), dove non c'è il server locale.
 * Uso: node tools/build-songs.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MUSIC = path.resolve(process.env.MUSIC_DIR || path.join(ROOT, '..', 'Music'));
const OUT = path.join(ROOT, 'songs');
const AUDIO_EXT = new Set(['.mp3', '.ogg', '.wav', '.m4a', '.flac', '.opus']);

/** Nome file ASCII sicuro per URL. */
export function slugify(name) {
  const ext = path.extname(name).toLowerCase();
  const base = path.basename(name, path.extname(name))
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return (base || 'brano') + ext;
}

fs.mkdirSync(OUT, { recursive: true });
const files = fs.readdirSync(MUSIC).filter((f) => AUDIO_EXT.has(path.extname(f).toLowerCase()))
  .sort((a, b) => a.localeCompare(b, 'it'));
const songs = [];
const used = new Set();
for (const file of files) {
  let slug = slugify(file);
  for (let i = 2; used.has(slug); i++) slug = slugify(file).replace(/(\.[a-z0-9]+)$/, `-${i}$1`);
  used.add(slug);
  fs.copyFileSync(path.join(MUSIC, file), path.join(OUT, slug));
  songs.push({ file, url: `songs/${slug}` });
}
fs.writeFileSync(path.join(OUT, 'songs.json'), JSON.stringify({ songs }, null, 2) + '\n');
console.log(`${songs.length} brani copiati in ${OUT}`);
