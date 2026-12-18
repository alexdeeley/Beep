import { Settings } from './config';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const KEY = 'orbital-rings-v1';
export type Screen = 'title' | 'play' | 'paused' | 'over';
/** Everything that is HTML: numbers, buttons, sheets, saved settings. */
export class UIController {
  settings: Settings = { music: 0.8, strikes: 0.75, glow: 0.8, trail: 0.8, swipe: 1.15, guide: true, haptics: true, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches, single: false, clean: false, muted: false };
  best = 0; onChange: () => void = () => {}; private shown: Record<string, string> = {}; private peek = 0;
  constructor() {
    try { const s = JSON.parse(localStorage.getItem(KEY) || '{}'); Object.assign(this.settings, s.settings || {}); this.best = +s.best || 0; } catch { /* storage unavailable */ }
    for (const k of ['music', 'strikes', 'glow', 'trail', 'swipe'] as const) {
      const el = $<HTMLInputElement>('s-' + k); el.value = String(this.settings[k]);
      el.addEventListener('input', () => { this.settings[k] = +el.value; this.changed(); });
    }
    for (const k of ['guide', 'haptics', 'reduced', 'single', 'clean'] as const) {
      const el = $<HTMLInputElement>('s-' + k); el.checked = this.settings[k];
      el.addEventListener('change', () => { this.settings[k] = el.checked; this.changed(); });
    }
    this.changed();
  }
  on(id: string, f: () => void) { $(id).addEventListener('click', e => { (e.currentTarget as HTMLElement).blur(); f(); }); }
  save() { try { localStorage.setItem(KEY, JSON.stringify({ settings: this.settings, best: this.best })); } catch { /* storage unavailable */ } }
  changed() {
    const m = $('mute'); m.setAttribute('aria-pressed', String(this.settings.muted)); m.setAttribute('aria-label', this.settings.muted ? 'Turn sound on' : 'Turn sound off');
    document.body.classList.toggle('muted', this.settings.muted); document.body.classList.toggle('clean', this.settings.clean);
    this.save(); this.onChange();
  }
  screen(s: Screen) { document.body.dataset.screen = s; }
  sheet(open: boolean) { $('settings').hidden = !open; if (open) $('s-close').focus({ preventScroll: true }); }
  get sheetOpen() { return !$('settings').hidden; }
  text(id: string, v: string) { if (this.shown[id] !== v) { this.shown[id] = v; $(id).textContent = v; } }
  light(f: number) { const v = `scaleX(${f.toFixed(3)})`; if (this.shown.light !== v) { this.shown.light = v; $('light').style.transform = v; } }
  low(b: boolean) { document.body.classList.toggle('low', b); }
  bump() { const e = $('score'); e.classList.remove('bump'); void e.offsetWidth; e.classList.add('bump'); }
  reveal() { document.body.classList.add('peek'); clearTimeout(this.peek); this.peek = window.setTimeout(() => document.body.classList.remove('peek'), 3000); }
}
