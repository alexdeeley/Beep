import { SLOT, TAU, clamp, difficulty, Settings } from './config';
import { RingManager } from './RingManager';
import { BallController } from './BallController';
import { PhysicsEngine } from './PhysicsEngine';
import { GestureController } from './GestureController';
import { Haptics } from './Haptics';
import { ParticleSystem } from './ParticleSystem';
import { Renderer } from './Renderer';
import { UIController, Screen } from './UIController';
import { Autopilot } from './Autopilot';
import { AudioMixer } from './AudioMixer';
import { GenerativeMusicEngine } from './GenerativeMusicEngine';
export class GameEngine {
  state: Screen = 'title'; drift = false; score = 0; escapes = 0; chain = 0; light = 1; clock = 0; timeScale = 1;
  haptics = new Haptics(); rings = new RingManager(); ball = new BallController(); parts = new ParticleSystem(); ui = new UIController();
  phys: PhysicsEngine; pilot: Autopilot; view: Renderer; hand: GestureController; music: GenerativeMusicEngine | null = null; ctx: AudioContext | null = null;
  private sinceEscape = 9; private idle = 0; private endAge = 0; private last = 0; private slow = 0; private memQ: { id: number; t: number }[] = [];
  private detent = { serial: -1, at: 0 }; private lastClick = 0; private runTime = 0; private shownScore = 0; private timer = 0;
  constructor(cv: HTMLCanvasElement) {
    this.view = new Renderer(cv); this.hand = new GestureController(cv);
    this.phys = new PhysicsEngine(this.ball, this.rings, {
      scale: f => { this.parts.scale(f); this.view.scale(f); },
      strike: s => {
        const R = this.rings.radius(0), c = s.ring.color;
        this.pilot.bounce();
        this.parts.strike(this.ball.x, this.ball.y, -Math.cos(s.angle), -Math.sin(s.angle), s.force, c);
        this.view.chords.push({ x: Math.cos(s.angle) * R, y: Math.sin(s.angle) * R, life: 1, c });
        if (this.state === 'play') this.music?.strike(s.x, s.y, s.force, s.angle, s.ring.serial);
      },
      escape: (ring, R, angle) => {
        this.parts.escape(ring, R, angle); this.view.chords = []; this.pilot.escaped();
        const play = this.state === 'play', chain = play && this.sinceEscape < 2.2 ? this.chain + 1 : 0;
        // the snap's force: the view is knocked toward the break and the next ring shudders with it
        this.view.kick(angle, (this.set().reduced ? 0.35 : 1) * (1 + 0.2 * Math.min(chain, 4)));
        const next = this.rings.rings[0]; next.hitAngle = angle; next.hitAge = 0; next.hitAmp = 1.3; next.flash = 0.8;
        if (!play) return;
        this.haptics.snap(chain);
        this.escapes++; this.chain = chain; this.sinceEscape = 0;
        this.score += Math.round((100 + 100 * this.light) * (1 + this.chain)); this.light = 1;
        this.ui.bump(); this.music?.escape(angle, ring.serial, this.chain);
      },
    });
    this.pilot = new Autopilot(this.phys);
    const ui = this.ui;
    ui.onChange = () => this.apply();
    ui.on('play', () => this.begin(false)); ui.on('drift', () => this.begin(true));
    ui.on('again', () => this.begin(this.drift)); ui.on('home', () => this.home()); ui.on('quit', () => this.drift ? this.end() : this.home());
    ui.on('resume', () => this.resume()); ui.on('pause', () => this.state === 'play' ? this.pause() : this.resume());
    ui.on('mute', () => { ui.settings.muted = !ui.settings.muted; ui.changed(); });
    ui.on('gear', () => { if (this.state === 'play') this.pause(); ui.sheet(true); }); ui.on('s-close', () => ui.sheet(false));
    ui.on('replay', () => { this.view.chartPath = []; this.memQ = []; this.music?.replayMemory(); });
    this.hand.onTap = () => ui.reveal();
    addEventListener('keydown', e => {
      if (e.key === 'Escape' && ui.sheetOpen) return ui.sheet(false);
      if ((e.key === ' ' || e.key === 'Escape') && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); if (this.state === 'play') this.pause(); else if (this.state === 'paused') this.resume(); }
    });
    document.addEventListener('visibilitychange', () => { if (document.hidden) { if (this.state === 'play') this.pause(); this.ctx?.suspend(); } else if (this.state !== 'paused') this.wake(); });
    // iPhone: sound may only start, or restart after a call, inside a finger-up event
    for (const ev of ['pointerup', 'touchend', 'click', 'keydown']) addEventListener(ev, () => { if (this.ctx && this.state !== 'paused') this.wake(); }, { passive: true });
    addEventListener('resize', () => this.layout()); addEventListener('orientationchange', () => setTimeout(() => this.layout(), 250));
    if (!this.haptics.available) document.getElementById('s-haptics-row')!.hidden = true;
    ui.screen('title'); this.apply(); this.layout(); document.fonts?.ready.then(() => this.layout());
    requestAnimationFrame(t => { this.last = t; this.frame(t); });
  }
  private set(): Settings { return this.ui.settings; }
  apply() {
    const s = this.set(); this.hand.strength = s.swipe; this.haptics.enabled = s.haptics; this.parts.reduced = s.reduced;
    if (this.music && this.ctx) this.music.mx.levels(s.music, s.strikes, s.muted, this.ctx.currentTime);
  }
  layout(snap = true) {
    const box = (q: string) => document.querySelector(q)!.getBoundingClientRect();
    const W = innerWidth, H = innerHeight, wide = W > H * 1.1, name = this.state === 'title' ? '#title' : this.state === 'over' ? '#over' : '';
    if (wide) this.view.resize(name ? box(name).right : 0, 4, W, H - 4, snap);
    else if (name) this.view.resize(0, box(name + ' .push').top, W, box(name + ' .push').bottom, snap);
    else this.view.resize(0, box('#hud').bottom, W, box('#foot').top, snap);
  }
  // ---- sound
  private wake() { const c = this.ctx; if (c && c.state !== 'running') c.resume().catch(() => {}); }
  private audio() {
    if (!this.ctx) {
      const nav = navigator as unknown as { audioSession?: { type: string } };
      try { if (nav.audioSession) nav.audioSession.type = 'playback'; } catch { /* older iOS */ }      // play even with the silent switch on
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      try {
        this.ctx = new AC({ latencyHint: 'interactive' });
        const b = this.ctx.createBufferSource(); b.buffer = this.ctx.createBuffer(1, 1, this.ctx.sampleRate); b.connect(this.ctx.destination); b.start(0);
        const ctx = this.ctx; this.music = new GenerativeMusicEngine(new AudioMixer(ctx), () => ctx.currentTime);
        this.music.onMemory = (id, t) => this.memQ.push({ id, t });
      } catch { this.ctx = null; this.music = null; return; }
      this.timer = window.setInterval(() => { if (this.ctx?.state === 'running') this.music?.tick(); }, 25);
      this.apply();
    }
    this.wake();
  }
  // ---- states
  private go(s: Screen) { this.state = s; this.ui.screen(s); this.layout(s === 'play'); }
  begin(drift: boolean) {
    this.drift = drift; document.body.classList.toggle('drift', drift); this.audio();
    this.rings.reset(); this.ball.reset(); this.parts.clear(); this.view.clear(); this.pilot.escaped(); this.hand.release();
    this.score = this.shownScore = this.escapes = this.chain = 0; this.light = 1; this.sinceEscape = 9; this.runTime = 0; this.idle = 0; this.memQ = [];
    this.music?.begin(); this.go('play');
  }
  pause() { if (this.state !== 'play') return; this.hand.release(); this.haptics.stop(); this.go('paused'); if (this.ctx) { const c = this.ctx; this.music!.mx.master.gain.setTargetAtTime(0, c.currentTime, 0.06); setTimeout(() => { if (this.state === 'paused') c.suspend(); }, 260); } }
  resume() { if (this.state !== 'paused') return; this.ui.sheet(false); this.wake(); this.apply(); this.go('play'); }
  home() { this.wake(); this.apply(); this.music?.silence(1.2); this.rings.reset(); this.ball.reset(); this.view.clear(); this.parts.clear(); this.go('title'); }
  end() {
    if (this.state === 'paused') { this.wake(); this.apply(); }
    this.endAge = 0; this.hand.release(); this.music?.finish();
    this.view.buildChart(this.music ? this.music.heard : []); this.memQ = [];
    const best = !this.drift && this.score > this.ui.best; if (best) { this.ui.best = this.score; this.ui.save(); }
    const n = `${this.escapes} escape${this.escapes === 1 ? '' : 's'}`;
    this.ui.text('o-score', (this.drift ? this.escapes : this.score).toLocaleString('en-US'));
    this.ui.text('o-note', this.drift ? `escape${this.escapes === 1 ? '' : 's'}` : best ? `${n}. Your best run yet` : `${n}. Best ${this.ui.best.toLocaleString('en-US')}`);
    this.ui.low(false); this.go('over');
  }
  // ---- one frame
  private frame(now: number) {
    requestAnimationFrame(t => this.frame(t));
    const real = Math.max(0, (now - this.last) / 1000); this.last = now;
    if (this.state !== 'paused') this.advance(Math.min(real, 0.05) * this.timeScale);
    // if the phone can't hold its frame rate, trade a little sharpness for smoothness
    if (!document.hidden && real < 0.2) { this.slow += (real > 0.021 ? 1 : -0.6); if (this.slow < 0) this.slow = 0; if (this.slow > 90 && this.view.maxDpr > 1.5) { this.view.maxDpr = Math.max(1.5, this.view.maxDpr - 0.5); this.slow = 0; this.layout(); } }
  }
  /** A click each time one of the turning ring's engraved marks passes, like the detents of a dial. */
  private ticks(only: number) {
    const g = this.rings.rings[only < 0 ? 0 : only], step = TAU / [36, 24, 24, 24][g.style], at = Math.floor(g.angle / step);
    if (this.detent.serial !== g.serial) { this.detent = { serial: g.serial, at }; return; }
    if (at === this.detent.at) return;
    this.detent.at = at; const f = clamp(Math.abs(g.omega) / 8, 0, 1);
    this.haptics.tick(f);
    if (this.clock - this.lastClick > 0.028) { this.lastClick = this.clock; this.music?.detent(f, g.serial); }
  }
  advance(dt: number) {
    this.clock += dt; const s = this.set(), play = this.state === 'play', over = this.state === 'over';
    let finger: number | null = null, only = -1;
    if (play) {
      finger = this.hand.read(dt); this.idle = this.hand.active ? 0 : this.idle + dt; this.runTime += dt; this.sinceEscape += dt;
      if (s.single && this.hand.active) { const r = this.hand.startRadius; for (let i = 0; i < 3; i++) if (Math.abs(r - SLOT[i]) < 0.12) only = i; }
      if (this.drift && this.idle > 7) finger = this.pilot.steer(1.8);
      const p = this.drift ? 22 * (1 - Math.exp(-(this.escapes + this.runTime / 20) / 22)) : this.escapes + this.runTime / 25, d = difficulty(p);
      this.ball.setSpeed(this.ball.speed + (d.speed - this.ball.speed) * (1 - Math.exp(-dt * 1.5)));
      if (!this.drift) { this.light -= dt / d.fuse; if (this.light <= 0) { this.light = 0; this.end(); } }
    } else if (this.state === 'title') { this.ball.setSpeed(0.78); finger = this.pilot.steer(1.7); }
    else if (over) { this.endAge += dt; this.ball.setSpeed(Math.max(0.02, 0.6 * Math.exp(-this.endAge * 2.2))); }
    this.view.glide(dt); this.hand.cx = this.view.cx; this.hand.cy = this.view.cy; this.hand.outer = this.view.R;
    this.phys.advance(dt, finger, only); this.parts.step(dt);
    if (play && this.hand.active) this.ticks(only); else this.detent.serial = -1;
    this.view.addTrail(this.ball, this.rings.rings[0].color, Math.round((s.reduced ? 26 : 54) + 60 * s.trail), dt);
    if (this.music && this.ctx?.state === 'running') {
      const w = this.rings.rings;
      this.music.control((this.ball.speed - 0.62) / 1.25, w.map(g => g.omega), w.map(g => g.angle), play ? clamp((0.42 - this.light) / 0.42, 0, 1) : 0);
      const t = this.ctx.currentTime; while (this.memQ.length && this.memQ[0].t <= t) { const q = this.memQ.shift()!, pt = this.view.chart[q.id]; if (pt) { pt.lit = 1; this.view.chartPath.push(q.id); } }
    }
    const fade = over ? clamp(1 - (this.endAge - 0.9) / 1.4, 0, 1) : 1; this.view.chartAlpha = over ? clamp((this.endAge - 1.8) / 1.4, 0, 1) : 0;
    const g = play && s.guide ? this.phys.predict() : null;
    this.view.draw(dt, this.rings, this.ball, this.parts, s, { alpha: fade, ball: over ? clamp(1 - this.endAge / 1.2, 0, 1) : 1, light: this.state === 'title' || this.drift ? 1 : this.light, guide: g, time: this.clock });
    if (play) {
      this.shownScore += (this.score - this.shownScore) * (1 - Math.exp(-dt * 9)); if (this.score - this.shownScore < 1) this.shownScore = this.score;
      this.ui.text('score', this.drift ? String(this.escapes) : Math.round(this.shownScore).toLocaleString('en-US'));
      this.ui.text('escapes', String(this.escapes)); this.ui.text('speed', (this.ball.speed / 0.62).toFixed(1) + '×');
      this.ui.light(this.drift ? 1 : this.light); this.ui.low(!this.drift && this.light < 0.35);
    }
  }
}
