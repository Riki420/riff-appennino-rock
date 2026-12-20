/**
 * Ricava artista e titolo dal nome di un file audio.
 * Esempi: "Fermio - Appennino Bolognese.mp3", 'Lana Punk ＂Paranoia＂ concerto ....mp3'
 * @param {string} file
 * @returns {{artist:string, title:string, extra:string}}
 */
export function parseSongName(file) {
  let name = file.replace(/\.[a-z0-9]+$/i, '')
    .replace(/[＂“”]/g, '"')
    .replace(/\((video|audio)? ?(ufficiale|official)[^)]*\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  const quoted = /^(.*?)\s*"\s*(.+?)\s*"\s*(.*)$/.exec(name);
  if (quoted && quoted[1]) {
    return { artist: quoted[1].trim(), title: quoted[2].trim(), extra: tidy(quoted[3]) };
  }
  const dash = name.split(' - ');
  if (dash.length >= 2) {
    return { artist: dash[0].trim(), title: dash.slice(1).join(' - ').trim(), extra: '' };
  }
  return { artist: 'Artista sconosciuto', title: name, extra: '' };
}

function tidy(s) {
  return s.replace(/\.{2,}$/, '').replace(/\s+/g, ' ').trim();
}
