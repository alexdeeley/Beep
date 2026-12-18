// Turns audit/results.json (from run.mjs) into audit/REPORT.md and audit/inventory.csv. Nothing here changes the site.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const results = JSON.parse(fs.readFileSync(path.join(here, 'results.json'), 'utf8'));
const apps = JSON.parse(fs.readFileSync(path.join(repo, 'apps.json'), 'utf8'));
const decisions = JSON.parse(fs.readFileSync(path.join(here, 'decisions.json'), 'utf8')); // curated overrides: { "<page>": { action, note } }

// Folders that hold the front-end of a Cloudflare Worker app. They are published as static files but need their Worker to do anything.
const WORKER_FRONTENDS = /^(blackjack|braille-blitz|drop-wall|newsy|play|ranker|roll|the-wall|todo)\//;
const NOISE = /^Failed to load resource/;
const SUBDOMAIN_NOTE = { 'blackjack': 'blackjack.deeley.org', 'braille-blitz': 'braille.deeley.org', 'drop-wall': 'drop.deeley.org', 'ranker': 'ranker.deeley.org', 'the-wall': '', 'todo': 'todo.deeley.org' };

const rows = [];
for (const [page, r] of Object.entries(results)) {
  const runs = Object.values(r.runs);
  const F = r.facts;
  const flags = [];
  const uniq = (a) => [...new Set(a)];
  const errors = uniq(runs.flatMap((x) => x.errors || []));
  const consoleErrors = uniq(runs.flatMap((x) => (x.consoleErrors || []).filter((m) => !NOISE.test(m))));
  const sameOriginFail = uniq(runs.flatMap((x) => x.failed404 || [])).filter((m) => !/favicon|apple-touch-icon|manifest/.test(m));
  const extFail = uniq(runs.flatMap((x) => x.failedExternal || []));
  const loaded = runs.length > 0 && runs.every((x) => x.status === 200);
  const blank = runs.length > 0 && runs.every((x) => x.blank);
  const animates = runs.some((x) => x.animates);
  const reacts = runs.some((x) => x.reactsToInput);
  const audioSignal = Math.max(0, ...runs.map((x) => x.audio?.maxRms || 0)) > 0.0005;
  const audioInit = Math.max(0, ...runs.map((x) => (x.audio?.contexts || 0) + (x.audio?.sourcesStarted || 0))) > 0 || audioSignal;
  const mediaPlayed = Math.max(0, ...runs.map((x) => x.audio?.media || 0)) > 0;
  const mobile = results[page].runs.mobile, desktop = results[page].runs.desktop;
  const overflowM = mobile?.dom?.overflowX ?? 0, overflowD = desktop?.dom?.overflowX ?? 0, overflowRot = Math.max(mobile?.rotatedOverflowX ?? 0, desktop?.rotatedOverflowX ?? 0);
  const responds = animates || reacts || audioSignal || mediaPlayed;
  const worker = WORKER_FRONTENDS.test(page);
  const needsDevice = F.usesMic || F.usesFile;
  const timedOut = runs.some((x) => x.timeout);

  if (errors.length) flags.push('JS_ERROR');
  if (sameOriginFail.length) flags.push('MISSING_RESOURCE');
  if (extFail.length) flags.push('EXTERNAL_FAIL');
  if (consoleErrors.length) flags.push('CONSOLE_ERROR');
  if (F.usesAudio && !audioInit) flags.push('AUDIO_NOT_STARTED');
  else if (F.usesAudio && audioInit && !audioSignal && !mediaPlayed) flags.push('AUDIO_SILENT_IN_TEST');
  if (overflowM > 2) flags.push('MOBILE_OVERFLOW');
  if (overflowRot > 2) flags.push('ROTATE_OVERFLOW');
  if (runs.some((x) => x.blankAfterResize)) flags.push('BLANK_AFTER_RESIZE');
  if (!F.viewportMeta) flags.push('NO_VIEWPORT_META');
  if (!F.backLink) flags.push('NO_BACK_LINK');
  if (timedOut) flags.push('TIMEOUT');
  if (F.externalHosts.length) flags.push('EXTERNAL_DEPS');
  if (needsDevice) flags.push('NEEDS_DEVICE_OR_FILE');
  if (!F.reducedMotion && (animates)) flags.push('NO_REDUCED_MOTION');

  let cls, why;
  if (worker) { cls = 'E'; why = 'Front-end of a Worker app; it needs its server, so a static load proves nothing.'; }
  else if (timedOut) { cls = 'E'; why = 'Too heavy to test: the page froze the browser for over 90 s in software rendering (a phone GPU may cope). Needs a check on a real iPhone.'; }
  else if (!loaded || blank || (errors.length && !responds)) { cls = 'D'; why = !loaded ? 'Did not load.' : blank ? 'Blank screen.' : 'JavaScript errors and no visible response.'; }
  else if (!responds && (needsDevice || runs.every((x) => (x.dom?.buttons || 0) === 0))) { cls = 'E'; why = needsDevice ? 'Needs a camera, microphone or file, or nothing observable happened in the scripted test.' : 'No observable response to scripted input.'; }
  else if (errors.length || runs.some((x) => x.blankAfterResize) || sameOriginFail.length) { cls = 'C'; why = errors.length ? 'Runs but throws JavaScript errors.' : sameOriginFail.length ? 'Runs but a file it needs is missing.' : 'Goes blank when resized or rotated.'; }
  else if (consoleErrors.length || extFail.length || overflowM > 2 || overflowRot > 2 || !F.viewportMeta || (F.usesAudio && !audioInit) || (F.usesAudio && audioInit && !audioSignal && !mediaPlayed)) { cls = 'B'; why = 'Works, with minor issues (see flags).'; }
  else if (responds) { cls = 'A'; why = 'Loads, responds to input, no errors.'; }
  else { cls = 'E'; why = 'No observable response to scripted input.'; }

  const rec = decisions[page];
  rows.push({ page, name: r.listed?.name || F.title || page, category: r.listed?.category || (worker ? 'Worker front-end (not linked)' : 'Not listed in apps.json'), listed: !!r.listed, cls, why, flags, errors, consoleErrors, sameOriginFail, extFail, audio: { init: audioInit, signal: audioSignal, maxRms: Math.max(0, ...runs.map((x) => x.audio?.maxRms || 0)) },
    uses: { audio: F.usesAudio, tone: F.usesTone, mic: F.usesMic, file: F.usesFile, webgl: F.usesWebGL, storage: F.usesStorage }, lastChanged: F.lastChanged, bytes: F.bytes, hosts: F.externalHosts, rec });
}

// ---- recommendations ---------------------------------------------------------------------------------------
for (const x of rows) {
  if (x.rec) continue;
  if (WORKER_FRONTENDS.test(x.page)) x.rec = { action: 'REMOVE (from the published site only)', note: 'Worker front-end copied into the static site. Not linked, not functional here; the live app is on its own domain. Keep in the repo.' };
  else if (!x.listed && x.page !== 'index.html' && x.page !== 'About.html' && x.page !== 'Classic.html') x.rec = { action: 'ARCHIVE', note: 'Published but not listed in apps.json, so nobody can find it from the directory.' };
  else if (x.cls === 'D') x.rec = { action: 'REPAIR', note: x.why };
  else if (x.cls === 'C') x.rec = { action: 'REPAIR', note: x.why };
  else if (x.cls === 'B') x.rec = { action: 'IMPROVE', note: x.flags.filter((f) => !['NO_BACK_LINK', 'EXTERNAL_DEPS', 'NO_REDUCED_MOTION', 'NEEDS_DEVICE_OR_FILE'].includes(f)).join(', ') || 'minor issues' };
  else if (x.cls === 'E') x.rec = { action: 'KEEP', note: 'Could not be verified automatically: needs a manual check.' };
  else x.rec = { action: 'KEEP', note: '' };
}

// Curated families: pages folded into a keeper are MERGE candidates.
for (const f of decisions.__families || []) {
  for (const p of f.fold) { const x = rows.find((r) => r.page === p); if (x && !WORKER_FRONTENDS.test(x.page)) x.rec = { action: 'MERGE', note: `fold into ${f.keep}` }; }
  const k = rows.find((r) => r.page === f.keep);
  if (k && k.rec.action === 'KEEP') k.rec.note = (k.rec.note ? k.rec.note + ' ' : '') + `Primary of the "${f.name}" family.`;
}

// ---- output ----------------------------------------------------------------------------------------------
const order = ['A', 'B', 'C', 'D', 'E'];
const label = { A: 'A. Fully functional', B: 'B. Functional with minor issues', C: 'C. Partially functional', D: 'D. Broken', E: 'E. Cannot be verified' };
const count = (f) => rows.filter(f).length;
const md = [];
md.push('# Deeley.org site audit', '', `Generated ${new Date().toISOString().slice(0, 10)} by \`audit/run.mjs\` and \`audit/report.mjs\`. **Nothing on the site was changed by this audit.**`, '');
md.push('## How this was tested', '',
  '- Every HTML file in the published site (`site/dist`, the exact files deployed) was opened in Chromium twice: an iPhone-sized touch profile (390×844) and a desktop profile (1280×800).',
  '- Each page then got taps at five points, four drag/swipe gestures, a dozen key presses, mouse-wheel, and up to 14 button clicks; the viewport was then rotated.',
  '- A tap on the Web Audio output measured whether **sound was actually produced** (not just whether an `AudioContext` exists). The browser was given a fake camera and microphone.',
  '- Page errors, console errors, failed requests, blank screens and horizontal overflow were recorded.',
  '', '**What this cannot tell you:** whether it feels right under a real thumb, whether it sounds good, behaviour in iPhone Safari specifically (this is Chromium), long-running memory use, or anything that needs a real camera, a video file or another person. Those pages are classed **E** rather than guessed at. A page is only called working if it visibly or audibly responded.', '');
md.push('## Summary', '', '| Class | Pages |', '|---|---|');
for (const c of order) md.push(`| ${label[c]} | ${count((x) => x.cls === c)} |`);
md.push(`| **Total** | **${rows.length}** |`, '');
const act = {};
for (const x of rows) { const k = x.rec.action.split(' ')[0]; act[k] = (act[k] || 0) + 1; }
md.push('| Recommendation | Pages |', '|---|---|', ...Object.entries(act).sort((a, b) => b[1] - a[1]).map(([k, v]) => `| ${k} | ${v} |`), '');
const flagCount = {};
for (const x of rows) for (const f of x.flags) flagCount[f] = (flagCount[f] || 0) + 1;
md.push('### Issues across the site', '', '| Flag | Pages | Meaning |', '|---|---|---|');
const meaning = { JS_ERROR: 'Uncaught JavaScript error', MISSING_RESOURCE: 'A file the page requests returns 404', EXTERNAL_FAIL: 'An external file failed to load', CONSOLE_ERROR: 'Errors logged to the console', AUDIO_NOT_STARTED: 'Page uses audio but no AudioContext was ever created in the test', AUDIO_SILENT_IN_TEST: 'AudioContext exists but no signal reached the output during the test (may need a specific action)', MOBILE_OVERFLOW: 'Page scrolls sideways on a phone', ROTATE_OVERFLOW: 'Scrolls sideways after rotating', BLANK_AFTER_RESIZE: 'Screen goes blank after rotating', NO_VIEWPORT_META: 'No viewport meta tag (renders tiny on phones)', NO_BACK_LINK: 'No way back to the directory from the page', TIMEOUT: 'Froze the test browser for over 90 s (heavy, or hung)', EXTERNAL_DEPS: 'Loads files from another website (fonts, CDNs): breaks offline', NEEDS_DEVICE_OR_FILE: 'Uses the camera, microphone or a file picker', NO_REDUCED_MOTION: 'Animates but never checks prefers-reduced-motion' };
for (const [f, n] of Object.entries(flagCount).sort((a, b) => b[1] - a[1])) md.push(`| \`${f}\` | ${n} | ${meaning[f] || ''} |`);
md.push('');

const table = (list) => ['| Page | Name | Category | Flags | Recommendation |', '|---|---|---|---|---|', ...list.map((x) => `| \`${x.page}\` | ${x.name} | ${x.category} | ${x.flags.filter((f) => !['NO_BACK_LINK', 'EXTERNAL_DEPS', 'NO_REDUCED_MOTION'].includes(f)).join(' ')} | **${x.rec.action}** ${x.rec.note ? '· ' + x.rec.note : ''} |`)];
for (const c of ['D', 'C', 'B', 'E']) {
  const list = rows.filter((x) => x.cls === c).sort((a, b) => a.page.localeCompare(b.page));
  md.push(`## ${label[c]} (${list.length})`, '');
  if (c === 'D' || c === 'C') for (const x of list) { md.push(`### \`${x.page}\` — ${x.name}`, `- ${x.why}`, ...(x.errors.length ? [`- Errors: ${x.errors.slice(0, 3).map((e) => '`' + e.replace(/`/g, "'").slice(0, 120) + '`').join('; ')}`] : []), ...(x.sameOriginFail.length ? [`- Missing: ${x.sameOriginFail.slice(0, 4).join(', ')}`] : []), `- Recommendation: **${x.rec.action}**${x.rec.note ? ' · ' + x.rec.note : ''}`, ''); }
  else md.push(...table(list), '');
}
md.push(`## ${label.A} (${count((x) => x.cls === 'A')})`, '', 'These loaded, responded to input and showed no errors. Full list in `inventory.csv`.', '');
// ---- directory and site-structure findings -------------------------------------------------------
md.push('## Directory and structure findings', '');
const paths = new Map();
for (const a of apps) paths.set(a.path, [...(paths.get(a.path) || []), a]);
const dupPaths = [...paths.values()].filter((v) => v.length > 1);
if (dupPaths.length) md.push('**The same page listed twice**', '', ...dupPaths.map((v) => `- \`${v[0].path}\` is listed as ${v.map((x) => `"${x.name}" in ${x.category}`).join(' and ')}.`), '');
const unlisted = rows.filter((x) => !x.listed && !WORKER_FRONTENDS.test(x.page) && !['index.html', 'About.html', 'Classic.html'].includes(x.page));
md.push('**Published but not listed in the directory**', '', ...unlisted.map((x) => `- \`${x.page}\` (class ${x.cls})`), '');
const workers = rows.filter((x) => WORKER_FRONTENDS.test(x.page));
md.push('**Worker app source is published as static files**', '', `The static site build copies ${workers.length} Worker front-ends (${workers.map((x) => x.page.split('/')[0]).join(', ')}) and their \`src/\` JavaScript and CSS to deeley.org. They are not linked and cannot work there (their server lives on its own domain), but they are publicly downloadable. Recommendation: exclude them from the site build (they stay in the repo).`, '');
const big = rows.filter((x) => x.bytes > 500 * 1024).sort((a, b) => b.bytes - a.bytes);
md.push('**Very large pages (over 500 KB)**', '', ...big.map((x) => `- \`${x.page}\` ${(x.bytes / 1048576).toFixed(1)} MB`), '', 'Large files are mostly embedded images or audio. They load slowly on mobile data; moving the assets out of the HTML would help.', '');
const ext = {};
for (const x of rows) for (const h of x.hosts) ext[h] = (ext[h] || 0) + 1;
md.push('**Pages that depend on other websites**', '', ...Object.entries(ext).sort((a, b) => b[1] - a[1]).map(([h, n]) => `- ${h}: ${n} page${n > 1 ? 's' : ''}`), '', 'If any of these hosts is down, those pages degrade or break. Self-hosting the font and library files removes the dependency and keeps pages working offline.', '');
const noBack = rows.filter((x) => !x.flags.includes('NO_BACK_LINK') === false && x.listed && !WORKER_FRONTENDS.test(x.page)).length;
const noMotion = rows.filter((x) => x.flags.includes('NO_REDUCED_MOTION')).length;
const noView = rows.filter((x) => x.flags.includes('NO_VIEWPORT_META')).map((x) => x.page);
md.push('**Consistency**', '', `- ${noBack} of the ${rows.filter((x) => x.listed).length} listed pages have no button back to the directory.`, `- ${noMotion} animated pages never check the reduced-motion setting.`, `- Pages with no viewport meta tag: ${noView.length ? noView.map((p) => '`' + p + '`').join(', ') : 'none'}.`, '');
const strobe = rows.filter((x) => results[x.page].facts.flashWarning).map((x) => x.page);
md.push(`- Pages whose source mentions flashing or strobing: ${strobe.length ? strobe.map((p) => '`' + p + '`').join(', ') : 'none'}. The home page has a site-wide warning; individual pages do not.`, '');
const fam = decisions.__families || [];
if (fam.length) {
  md.push('## Families of near-duplicates (MERGE candidates)', '', 'Nothing has been merged. For each family the suggestion is which page to keep as the main one; the others can fold into it as modes or be archived (kept recoverable, URL redirected).', '');
  for (const f of fam) md.push(`- **${f.name}** — keep \`${f.keep}\`; fold in: ${f.fold.map((p) => '`' + p + '`').join(', ')}. ${f.note || ''}`);
  md.push('');
}
const named = ['SmoothWaveField.html', 'HighContrastKaleidoscope.html', 'OrbitalDots.html', 'SwipeStretchLines.html'].map((p) => rows.find((x) => x.page === p)).filter(Boolean);
md.push('## The four pages named in the outside review', '', ...named.map((x) => `- \`${x.page}\` — class **${x.cls}**: ${x.why}`), '');
md.push('## Suggested next steps (nothing below has been done)', '',
  '1. **Stop publishing Worker app source** (9 folders) by excluding them from the site build. Safe: they stay in the repo and the real apps are on their own domains.',
  '2. **Repair** the pages listed under class C (a handful of one-line fixes: a missing argument, a negative canvas radius, a missing image, an unguarded `undefined`).',
  '3. **Directory data**: remove the double listing of Vocal Synth; move games filed under Art (One Hand Moto, Peggle Noir) to Games; decide on the unlisted pages.',
  '4. **Check on a real iPhone** the class E pages and the AUDIO_SILENT ones: the test cannot press the one button that starts their sound.',
  '5. **Merge families** (section above) only after you have picked the keepers. Old URLs would redirect, and the old pages would be archived, not deleted.',
  '6. Then the homepage redesign, project statuses (Finished / Experiment / Needs repair) and a recently-created section. The statuses can come straight from this audit\'s classes.',
  '7. Turn `audit/run.mjs` into a CI smoke test so the classes stay current.', '');
fs.writeFileSync(path.join(here, 'REPORT.md'), md.join('\n'));
const csv = [['page', 'name', 'category', 'class', 'recommendation', 'note', 'flags', 'audio_signal', 'audio_expected', 'last_changed', 'kb'].join(',')];
const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
for (const x of rows.sort((a, b) => a.page.localeCompare(b.page))) csv.push([x.page, x.name, x.category, x.cls, x.rec.action, x.rec.note, x.flags.join(' '), x.audio.signal, x.uses.audio, x.lastChanged, (x.bytes / 1024).toFixed(0)].map(q).join(','));
fs.writeFileSync(path.join(here, 'inventory.csv'), csv.join('\n'));
console.log(order.map((c) => `${c}:${count((x) => x.cls === c)}`).join(' '), 'total', rows.length);
