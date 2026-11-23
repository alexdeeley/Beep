/* ===== WORD TOWER CORE — pure game logic, no DOM. Shared by the game, the tests and the leaderboard server. ===== */
(function (G) {
  'use strict';
  const ALPHA = 'abcdefghijklmnopqrstuvwxyz';

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ---------- Dictionary (sorted array + Set; prefix queries by binary search) ---------- */
  class Dictionary {
    constructor(words) {
      this.words = words;               // must be sorted, lowercase a-z
      this.set = new Set(words);
    }
    has(w) { return this.set.has(w); }
    lowerBound(s) {
      let lo = 0, hi = this.words.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (this.words[m] < s) lo = m + 1; else hi = m; }
      return lo;
    }
    range(prefix) { return [this.lowerBound(prefix), this.lowerBound(prefix + '{')]; }
    /** Is there any word starting with prefix whose length >= minLen? */
    hasCompletion(prefix, minLen) {
      const [lo, hi] = this.range(prefix);
      if (hi <= lo) return false;
      const cap = Math.min(hi, lo + 6000);
      for (let i = lo; i < cap; i++) if (this.words[i].length >= minLen) return true;
      return hi - lo > 6000;
    }
    /** For each letter, how many words continue prefix+letter (only letters that can still reach minLen). */
    viableNext(prefix, minLen) {
      const out = [];
      for (const ch of ALPHA) {
        const p = prefix + ch;
        const [lo, hi] = this.range(p);
        if (hi > lo && this.hasCompletion(p, minLen)) out.push({ ch, count: hi - lo });
      }
      return out;
    }
  }

  function create(cfg) {
    const stages = cfg.stages;
    const ex = cfg.extrapolate;

    /* ---------- Progression ---------- */
    const stageCache = [];
    function stage(i) {
      if (i < stages.length) return Object.assign({ index: i }, stages[i]);
      if (stageCache[i]) return stageCache[i];
      const prev = stage(i - 1), last = stages[stages.length - 1];
      const k = i - (stages.length - 1);
      const s = Object.assign({}, prev, {
        index: i,
        score: Math.round(prev.score * ex.scoreGrowth / 100) * 100,
        minLen: last.minLen + Math.floor(k / ex.minLenEvery),
        time: Math.max(ex.minTime, prev.time + ex.timeStep),
        vowelMul: Math.max(ex.vowelMulFloor, prev.vowelMul - 0.02),
        rareMul: Math.min(ex.rareMulMax, prev.rareMul + 1),
        viable: 1,
      });
      stageCache[i] = s;
      return s;
    }
    function stageForScore(score) { let i = 0; while (stage(i + 1).score <= score) i++; return i; }

    /* ---------- Scoring ---------- */
    function isRareLetter(ch) { return cfg.rareLetters.includes(ch); }
    function lengthMultiplier(n) {
      const t = cfg.lengthMultipliers;
      if (t[n] != null) return t[n];
      const keys = Object.keys(t).map(Number).sort((a, b) => a - b);
      const maxK = keys[keys.length - 1];
      if (n > maxK) return t[maxK] + (n - maxK) * cfg.lengthMultiplierBeyond;
      return 1;
    }
    function lengthBonus(n) {
      const k = n - cfg.lengthBonus.from + 1;
      return k <= 0 ? 0 : cfg.lengthBonus.step * k * (k + 1) / 2;
    }
    function comboMultiplier(streak) {
      return Math.min(cfg.combo.max, 1 + cfg.combo.step * Math.max(0, streak - 1));
    }
    function jackpotFor(n) {
      let j = null;
      for (const jp of cfg.jackpots) if (n >= jp.len) j = jp;
      return j;
    }
    /** streak = number of consecutive valid words INCLUDING this one */
    function scoreWord(word, streak) {
      let base = 0, rareCount = 0;
      for (const ch of word) { base += cfg.letterValues[ch] || 0; if (isRareLetter(ch)) rareCount++; }
      const rare = rareCount * cfg.rareLetterBonus;
      const lb = lengthBonus(word.length);
      const lm = lengthMultiplier(word.length);
      const cm = comboMultiplier(streak);
      const jp = jackpotFor(word.length);
      const jackpot = jp ? jp.bonus : 0;
      const total = Math.round((base + rare + lb) * lm * cm) + jackpot;
      return { base, rare, rareCount, lengthBonus: lb, lengthMult: lm, comboMult: Math.round(cm * 100) / 100, jackpot, jackpotLabel: jp ? jp.label : '', total };
    }

    /* ---------- Rarity heuristic (for definition pop-ups) ---------- */
    function obscurity(word, bigram) {
      const s = '^' + word + '$'; let lp = 0;
      for (let i = 0; i < s.length - 1; i++) lp += (bigram.b[s[i] + s[i + 1]] ?? -8);
      return lp / (s.length - 1);
    }
    function isObscure(word, bigram) {
      if (word.length < cfg.rarity.minLen) return false;
      let rc = 0; for (const ch of word) if (isRareLetter(ch)) rc++;
      if (rc >= cfg.rarity.rareLetterCount) return true;
      return bigram ? obscurity(word, bigram) < bigram.t : false;
    }

    /* ---------- Run state (identical rules on client and server) ---------- */
    function newRun() {
      return { score: 0, stage: 0, lives: cfg.lives, streak: 0, used: new Set(), words: [], longest: '', maxMinLen: stage(0).minLen, over: false };
    }
    function validate(run, word, dict) {
      const minLen = stage(run.stage).minLen;
      if (!word || word.length === 0) return { ok: false, reason: 'empty' };
      if (!/^[a-z]+$/.test(word)) return { ok: false, reason: 'invalid' };
      if (word.length < minLen) return { ok: false, reason: 'short', minLen };
      if (run.used.has(word)) return { ok: false, reason: 'used' };
      if (!dict.has(word)) return { ok: false, reason: 'notword' };
      return { ok: true };
    }
    function applyWord(run, word, dict) {
      if (run.over) return { ok: false, reason: 'over' };
      const v = validate(run, word, dict);
      if (!v.ok) return v;
      run.used.add(word);
      run.streak++;
      const breakdown = scoreWord(word, run.streak);
      run.score += breakdown.total;
      run.words.push(word);
      if (word.length > run.longest.length) run.longest = word;
      const stageUps = [];
      let s;
      while ((s = stageForScore(run.score)) > run.stage) {
        run.stage++;
        const bonus = cfg.milestoneBonusPerStage * run.stage;
        run.score += bonus;
        stageUps.push({ stage: run.stage, bonus, info: stage(run.stage) });
      }
      run.maxMinLen = Math.max(run.maxMinLen, stage(run.stage).minLen);
      return { ok: true, breakdown, stageUps };
    }
    function applyTimeout(run) {
      if (run.over) return { over: true };
      run.lives--; run.streak = 0;
      if (run.lives <= 0) { run.lives = 0; run.over = true; }
      return { over: run.over, lives: run.lives };
    }

    /** Server-side replay: events = [{type:'word', w, t, letters?}|{type:'timeout', t}], t = game-time ms (pause excluded). */
    function replay(events, dict) {
      const run = newRun();
      let lastT = 0;
      const T = cfg.timing;
      if (!Array.isArray(events) || events.length > 5000) return { ok: false, error: 'bad events' };
      for (let i = 0; i < events.length; i++) {
        const e = events[i];
        if (!e || typeof e.t !== 'number' || !isFinite(e.t) || e.t < lastT) return { ok: false, error: 'bad time @' + i };
        const gap = e.t - lastT;
        const limit = stage(run.stage).time * 1000 + T.slackMs;
        if (run.over) return { ok: false, error: 'events after game over' };
        if (e.type === 'word') {
          if (typeof e.w !== 'string' || e.w.length > 64) return { ok: false, error: 'bad word @' + i };
          if (gap < e.w.length * T.minMsPerLetter) return { ok: false, error: 'too fast @' + i };
          if (gap > limit) return { ok: false, error: 'over time @' + i };
          const r = applyWord(run, e.w, dict);
          if (!r.ok) return { ok: false, error: 'rejected word ' + e.w + ' (' + r.reason + ')' };
        } else if (e.type === 'timeout') {
          if (gap < stage(run.stage).time * 1000 - T.slackMs) return { ok: false, error: 'early timeout @' + i };
          applyTimeout(run);
        } else return { ok: false, error: 'bad event type @' + i };
        lastT = e.t;
      }
      if (!run.over) return { ok: false, error: 'game not finished' };
      return { ok: true, run };
    }

    /* ---------- Adaptive letter generation ---------- */
    function weightedPick(items, wf, rng) {
      let sum = 0; for (const it of items) sum += wf(it);
      if (sum <= 0) return items[Math.floor(rng() * items.length)];
      let r = rng() * sum;
      for (const it of items) { r -= wf(it); if (r <= 0) return it; }
      return items[items.length - 1];
    }
    function letterWeight(ch, st) {
      let w = cfg.letterFreq[ch] || 0.1;
      if (cfg.vowels.includes(ch)) w *= st.vowelMul;
      if (isRareLetter(ch) || ch === 'k' || ch === 'v') w *= isRareLetter(ch) ? st.rareMul : Math.sqrt(st.rareMul);
      return w;
    }
    /**
     * Build a row of 5 distinct letters for the given current prefix.
     * Guarantees at least `st.viable` letters (or all available) that keep a word of >= minLen reachable.
     * Rare letters only appear as viable letters, so they are exciting rather than traps.
     */
    function generateRow(prefix, stageIdx, dict, rng) {
      const st = stage(stageIdx);
      const minLen = Math.max(st.minLen, prefix.length + 1);
      const viable = dict.viableNext(prefix, minLen);
      const viableMap = new Map(viable.map(v => [v.ch, v.count]));
      const row = [];
      const rareIn = () => row.filter(isRareLetter).length;
      const pool = viable.slice();
      const need = Math.min(st.viable, pool.length);
      while (row.length < need && pool.length) {
        const pick = weightedPick(pool, v => {
          if (isRareLetter(v.ch) && rareIn() >= cfg.maxRarePerRow) return 0;
          return Math.pow(v.count, st.gamma) * Math.sqrt(letterWeight(v.ch, st));
        }, rng);
        row.push(pick.ch);
        pool.splice(pool.indexOf(pick), 1);
      }
      let guard = 0;
      while (row.length < 5 && guard++ < 400) {
        let ch;
        if (pool.length && rng() < st.viableBias) {
          ch = weightedPick(pool, v => Math.sqrt(letterWeight(v.ch, st)) * Math.pow(v.count, st.gamma * 0.5), rng).ch;
        } else {
          ch = weightedPick(ALPHA.split(''), c => letterWeight(c, st), rng);
        }
        if (row.includes(ch)) continue;
        if (cfg.vowels.includes(ch) && row.filter(c => cfg.vowels.includes(c)).length >= (cfg.maxVowelsPerRow || 5)) continue;
        if (isRareLetter(ch) && (!viableMap.has(ch) || rareIn() >= cfg.maxRarePerRow)) continue;
        row.push(ch);
        const pi = pool.findIndex(v => v.ch === ch); if (pi >= 0) pool.splice(pi, 1);
      }
      for (const c of ALPHA) { if (row.length >= 5) break; if (!row.includes(c) && !isRareLetter(c)) row.push(c); }
      for (let i = row.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [row[i], row[j]] = [row[j], row[i]]; }
      return { letters: row, viable: row.filter(c => viableMap.has(c)) };
    }

    return { cfg, stage, stageForScore, scoreWord, lengthMultiplier, lengthBonus, comboMultiplier, jackpotFor, isRareLetter, isObscure, obscurity,
      newRun, validate, applyWord, applyTimeout, replay, generateRow };
  }

  G.WTCore = { create, Dictionary, mulberry32, ALPHA };
})(typeof globalThis !== 'undefined' ? globalThis : this);
