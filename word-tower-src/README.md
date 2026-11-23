# WORD TOWER

## Files
- **word-tower.html** — the whole game in one file: dictionary, rules, audio, effects and stats. Open it in any modern browser. It works offline.
- **word-tower-server.js** — the worldwide leaderboard. Needs Node 18 or later and has no dependencies.
- **source/** — the game's source code, split into modules: `core.js` (rules, letter generation, scoring, run replay), `app.js` (UI, audio, effects, stats, leaderboard client), `template.html` (layout and CSS) and `config.json` (balance). `build.py` puts them back together into `word-tower.html`; `test.js` runs 21 checks (`node source/test.js`); `expand.py` regenerates the dictionary.

## Font
All text uses a bold fixed-width typewriter font, so similar letters such as I, l and 1 or O and 0 are easy to tell apart. The game asks the device for Courier Prime, Courier New or Courier, then falls back to whatever monospace font the device has (on Android that's usually Droid Sans Mono rather than a typewriter face). No font file is bundled, so it still works offline.

## Leaderboard modes
- **LOCAL DEMO** (the default): if no server is set, scores are saved only on this device, and the game labels them that way everywhere.
- **WORLDWIDE**: run the server, then use one of these:
  1. **Easiest:** `node word-tower-server.js` serves the game itself at `http://localhost:8787/`, with the leaderboard switched on automatically.
  2. **Game hosted somewhere else:** set the server URL in **Settings → Leaderboard server**, set `"leaderboardUrl"` in the `wt-config` block, or add `?lb=https://your-server` to the game's URL. On the server, set `ALLOW_ORIGIN=https://your-game-site` to lock down CORS.

What you need to go live: any host that runs Node (Fly.io, Render, Railway or a small VPS) plus a persistent disk for `word-tower-scores.json`. Set `DATA` to the file's location. Behind a reverse proxy, also set `TRUST_PROXY=1`. Storage is a single atomic JSON file. For high traffic, swap in SQLite or Postgres. The `db` read and write are in one small section of the server.

### Anti-cheat
The server takes the game's rules straight from `word-tower.html`, so the client and server can never disagree. It replays every run word by word and checks:
- each word is in the dictionary
- each word meets the minimum length for the stage reached at that moment
- no word is used twice
- combos, milestone bonuses and lives are recalculated
- the claimed score matches exactly
- timing is plausible: no superhuman letter speed, no word slower than its timer, no early timeouts
- the run actually ended
- the run ID hasn't been used before

It also applies per-IP rate limits, caps the request size and cleans up nicknames, including a small blocklist. **Limitation:** the server does not know which letter rows the player was really offered. A determined cheater could script valid words with human-like timing. Closing that gap would need server-issued seeds and replaying the letter generation, which is a possible next step.

## Configuration
Everything that controls the game's balance is in the `<script id="wt-config">` JSON inside the HTML:
- stages: score thresholds, minimum length, timer, vowel and rare-letter weighting, and guaranteed playable letters per row
- endless stages after the last one: how thresholds, timer and minimum length change
- letter values, the rare-letter bonus, length bonuses and multipliers, combo step and cap, and the jackpot tiers
- lives

## Dictionary
About 112,000 words, built from the Hunspell en_US list (SCOWL, © Kevin Atkinson; permissive license, notice included in the HTML). Proper nouns, abbreviations and Roman numerals have been removed. Inflected forms are included.

**This is not an official Scrabble list.** The usual permissive choice is **ENABLE** (public domain, about 172,000 words), which I couldn't download in this environment. To swap it in, replace the base64 in `<script id="wt-dict">` with `gzip -9 enable1.txt | base64 -w0` (sorted, lowercase, one word per line).

## Rare-word definitions
"Rare word" is a heuristic: words of 5+ letters with 2 or more of J, Q, X or Z, or the most unusual 3% by letter-pattern statistics. When online, the game looks up definitions from the free dictionaryapi.dev. Offline, it still shows the rare-word badge.
