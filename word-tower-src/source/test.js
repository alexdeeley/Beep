const assert = require('assert');
const { Core, DICT, cleanNick } = require(require('path').join(__dirname,'..','word-tower-server.js'));
const { WTCore } = globalThis.WTCore ? globalThis : { WTCore: null };
let pass = 0; const t = (name, fn) => { try { fn(); pass++; console.log('✓', name); } catch (e) { console.log('✗', name, '\n   ', e.message); process.exitCode = 1; } };
const run = () => Core.newRun();

t('dictionary accepts common, obscure and plural words', () => { for (const w of ['cat','quiz','jazz','aardvarks','zymurgy','oxen','syzygy','fjord']) assert(DICT.has(w), w); });
t('dictionary rejects non-words', () => { for (const w of ['xqz','catt','abcde']) assert(!DICT.has(w), w); });
t('valid word scores and is recorded', () => { const r = run(); const x = Core.applyWord(r, 'cat', DICT); assert(x.ok && r.score > 0 && r.used.has('cat')); });
t('invalid word rejected', () => { const r = run(); assert.equal(Core.applyWord(r, 'catt', DICT).reason, 'notword'); assert.equal(r.score, 0); });
t('repeated word rejected', () => { const r = run(); Core.applyWord(r, 'cat', DICT); assert.equal(Core.applyWord(r, 'cat', DICT).reason, 'used'); });
t('minimum length enforced', () => { const r = run(); assert.equal(Core.applyWord(r, 'at', DICT).reason, 'short'); });
t('minimum length rises at milestones and applies immediately', () => {
  const r = run(); Core.applyWord(r, 'quizzing', DICT); assert(r.stage >= 1, 'stage ' + r.stage);
  const min = Core.stage(r.stage).minLen; assert(min >= 4);
  assert.equal(Core.applyWord(r, 'dog', DICT).reason, 'short');
});
t('longer words always allowed', () => { const r = run(); assert(Core.applyWord(r, 'internationalization', DICT).ok || Core.applyWord(r, 'unhappinesses', DICT).ok); });
t('rare-letter bonus applied', () => { const a = Core.scoreWord('zap', 1), b = Core.scoreWord('cap', 1); assert(a.rare === 15 && b.rare === 0 && a.total > b.total); });
t('long-word multiplier + length bonus grow', () => { const s = [3,4,5,6,7,8].map(n => Core.lengthMultiplier(n)); for (let i = 1; i < s.length; i++) assert(s[i] > s[i-1]); assert(Core.lengthBonus(8) > Core.lengthBonus(5)); });
t('combo multiplier increases with streak and caps', () => { assert(Core.comboMultiplier(1) === 1 && Core.comboMultiplier(3) > Core.comboMultiplier(2) && Core.comboMultiplier(99) === 3); });
t('jackpots for 8/10/12+ letters', () => { assert.equal(Core.scoreWord('elephant',1).jackpot, 250); assert.equal(Core.scoreWord('chandelier',1).jackpot, 1000); assert.equal(Core.scoreWord('extravaganza',1).jackpot, 5000); });
t('timeout costs a life, resets combo, ends game at 0', () => { const r = run(); Core.applyWord(r,'cat',DICT); Core.applyTimeout(r); assert(r.lives === 2 && r.streak === 0 && !r.over); Core.applyTimeout(r); Core.applyTimeout(r); assert(r.over); });
t('timer shortens with difficulty', () => { assert(Core.stage(0).time > Core.stage(9).time && Core.stage(30).time >= 24); });
t('progression extrapolates endlessly (min length keeps rising)', () => { assert(Core.stage(14).minLen > Core.stage(9).minLen && Core.stage(14).score > Core.stage(13).score); });
t('every generated row keeps a word reachable (5000 rows, all stages)', () => {
  const rng = WTCoreRef().mulberry32(42);
  for (let k = 0; k < 5000; k++) {
    const si = k % 16; const st = Core.stage(si); let p = '';
    // walk a random viable path a few steps, check each row has a viable letter
    for (let d = 0; d < 6; d++) {
      const row = Core.generateRow(p, si, DICT, rng);
      assert.equal(row.letters.length, 5); assert.equal(new Set(row.letters).size, 5);
      assert(row.viable.length >= 1, `no viable letter for "${p}" stage ${si}`);
      p += row.viable[Math.floor(rng() * row.viable.length)];
      if (p.length >= st.minLen && DICT.has(p)) break;
    }
  }
});
t('rare letters appear more often at higher stages, never as dead traps', () => {
  const rng = WTCoreRef().mulberry32(9); const count = si => { let n = 0; for (let i = 0; i < 2000; i++) n += Core.generateRow('', si, DICT, rng).letters.filter(c => 'jqxz'.includes(c)).length; return n; };
  const lo = count(0), hi = count(12); assert(hi > lo, `${lo} vs ${hi}`);
  for (let i = 0; i < 500; i++) { const r = Core.generateRow('q', 3, DICT, rng); for (const c of r.letters) if ('jqxz'.includes(c)) assert(r.viable.includes(c)); }
});
t('vowels thin out at higher stages', () => {
  const rng = WTCoreRef().mulberry32(5); const v = si => { let n = 0; for (let i = 0; i < 3000; i++) n += Core.generateRow('', si, DICT, rng).letters.filter(c => 'aeiou'.includes(c)).length; return n; };
  assert(v(0) > v(12));
});
t('server replay accepts an honest run and recomputes score', () => {
  const ev = [{ type: 'word', w: 'cat', t: 4000 }, { type: 'word', w: 'quiz', t: 9000 }, { type: 'timeout', t: 9000 + Core.stage(1).time * 1000 }];
  const tmp = run(); Core.applyWord(tmp,'cat',DICT); Core.applyWord(tmp,'quiz',DICT);
  ev.push({ type: 'timeout', t: ev[2].t + Core.stage(tmp.stage).time * 1000 }, { type: 'timeout', t: ev[2].t + 2 * Core.stage(tmp.stage).time * 1000 });
  const r = Core.replay(ev, DICT); assert(r.ok, r.error); assert.equal(r.run.score, tmp.score);
});
t('server replay rejects forged runs', () => {
  assert(!Core.replay([{ type: 'word', w: 'xqzv', t: 3000 }], DICT).ok);
  assert(!Core.replay([{ type: 'word', w: 'cat', t: 3000 }, { type: 'word', w: 'cat', t: 6000 }], DICT).ok);
  assert(/too fast/.test(Core.replay([{ type: 'word', w: 'elephant', t: 100 }], DICT).error));
  assert(/early/.test(Core.replay([{ type: 'timeout', t: 1000 }], DICT).error));
  assert(/not finished/.test(Core.replay([{ type: 'word', w: 'cat', t: 3000 }], DICT).error));
});
t('nickname sanitising', () => { assert.equal(cleanNick('  <b>Ace</b>!! '), 'BACEB'); assert.equal(cleanNick(''), null); assert.equal(cleanNick('sh1tlord'), null); assert.equal(cleanNick('averyveryverylongname'), 'AVERYVERYVER'); });
function WTCoreRef() { return require('vm') && globalThis.__wt || (globalThis.__wt = (() => { const fs = require('fs'); const h = fs.readFileSync(require('path').join(__dirname,'..','word-tower.html'),'utf8'); const sb = {}; sb.globalThis = sb; require('vm').runInNewContext(h.match(/<script id="wt-core">([\s\S]*?)<\/script>/)[1], sb); return sb.WTCore; })()); }
console.log(`\n${pass} passed`);
