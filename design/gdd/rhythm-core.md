# RIFF — Appennino Rock: nucleo ritmico

## Overview
Gioco ritmico a corsie: le note scendono su una tastiera in prospettiva e il giocatore preme il tasto della corsia quando la nota tocca la linea di colpo. Gli spartiti sono generati automaticamente analizzando i brani della cartella `Music` (nessun file di spartito da scrivere a mano).

## Player Fantasy
Suonare dal vivo i pezzi delle band locali (Fermio, Lana Punk…) come su un palco.

## Detailed Rules
- Difficoltà: Facile (3 corsie), Medio (4), Difficile (5), Esperto (5). Tasti in `keys`.
- Una nota si colpisce premendo il tasto entro la finestra di giudizio; fuori finestra non succede nulla (nessuna penalità per pressioni a vuoto).
- Nota non colpita entro la finestra più larga = mancata: combo azzerata, energia giù, volume smorzato per un attimo.
- Note tenute: tenere premuto fino alla fine della coda; i punti scorrono finché si tiene.
- Overdrive: si carica colpendo note; da `min_to_activate` si attiva con Spazio e moltiplica i punti finché si esaurisce.
- Energia a 0 = esibizione fallita (salvo modalità senza fallimento).

## Formulas
- Punti nota = `points(giudizio) × moltiplicatore`; moltiplicatore = `min(max_multiplier, 1 + floor(combo / notes_per_multiplier)) × (overdrive ? overdrive.multiplier : 1)`.
- Punti tenuta = `points_per_second × secondi tenuti × moltiplicatore`.
- Precisione = media di `points(giudizio)/points(perfetto)` su tutte le note (mancata = 0). Stelle = 1 + soglie `star_thresholds` superate.
- Generazione spartito: flusso spettrale su 5 bande (hop 10 ms, tempo = centro della finestra + interpolazione parabolica del picco) → picchi sopra media mobile × `threshold_mul` → ogni attacco rifinito al millisecondo sul segnale grezzo (massima salita di energia entro ±`refine_window`) → battito stimato con autocorrelazione + programmazione dinamica (segue le variazioni di tempo dal vivo) → posizione sulla griglia (battito / ottavo / sedicesimo / fuori) → forza pesata `strength × grid_bonus[griglia]` → si tengono i più forti (frazione `density`) a distanza ≥ `min_gap` → corsia = rango percentile del centroide spettrale → accordi sopra il percentile `chord_percentile` → note tenute se il gap ≥ `sustain_min_gap` e l'energia resta alta.
- Tempo di una pressione = istante dell'evento tastiera (`event.timeStamp`), convertito nel tempo audio udibile tramite `getOutputTimestamp`, meno `offset_ms`. Le note vengono disegnate `visual_lead_seconds` in avanti per compensare il ritardo di visualizzazione.

## Edge Cases
- Brano senza onset (silenzio): messaggio e ritorno al menu.
- Pausa: l'AudioContext è sospeso, l'orologio di gioco congelato.
- Latenza audio/cuffie Bluetooth: slider di calibrazione (`offset_ms`).

## Dependencies
Web Audio API (decodifica e riproduzione), Canvas 2D, Web Worker (analisi), server locale `tools/server.mjs`.

## Tuning Knobs
Tutto in `assets/data/gameplay_config.json`: finestre e punti dei giudizi, energia, overdrive, densità/distanze per difficoltà, lead-in, velocità.

## Acceptance Criteria
- Ogni brano in `Music` compare nel menu e genera uno spartito giocabile a tutte le difficoltà.
- Difficoltà più alte hanno più note (test in `tests/unit/gameplay/chart.test.mjs`).
- Colpire a tempo dà PERFETTO; non colpire dà MANCATA e azzera la combo.
