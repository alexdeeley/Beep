import { CFG, clamp, wrap } from './config';
import { RingManager, Ring } from './RingManager';
import { BallController } from './BallController';
export interface Strike { angle: number; x: number; y: number; force: number; ring: Ring; rim: boolean; }
export interface PhysicsEvents {
  strike(s: Strike): void;
  escape(ring: Ring, radius: number, angle: number): void;
  scale(f: number): void;
}
/**
 * Ball against a circular arc with two rounded ends. Steps are sized so that neither the ball nor the
 * ring's edge travels more than a fifth of the ball's radius at once, so nothing can be skipped over.
 */
export class PhysicsEngine {
  private quiet = 0;
  constructor(public ball: BallController, public rings: RingManager, private ev: PhysicsEvents) {}
  advance(dt: number, finger: number | null, only = -1) {
    const fastest = Math.max(this.ball.speed + 0.5, ...this.rings.rings.map(g => Math.abs(g.omega)), Math.abs(finger || 0)) ;
    const n = Math.max(1, Math.ceil(Math.min(fastest, CFG.maxOmega) * dt / (CFG.ballR * 0.2)));
    for (let i = 0; i < n; i++) this.sub(dt / n, finger, only);
  }
  private sub(h: number, finger: number | null, only: number) {
    const b = this.ball, m = this.rings;
    const f = m.stepZoom(h);
    b.x *= f; b.y *= f; this.ev.scale(f);
    m.drive(h, finger, only); m.rotate(h);
    b.x += b.vx * h; b.y += b.vy * h;
    this.quiet -= h;
    this.collide();
  }
  private collide() {
    const b = this.ball, g = this.rings.rings[0], R = this.rings.radius(0);
    const reach = CFG.ballR + CFG.wall, d = Math.hypot(b.x, b.y) || 1e-9, a = Math.atan2(b.y, b.x);
    let nx: number, ny: number, dist: number, rim = false;
    if (Math.abs(wrap(a - g.angle)) >= g.half) {         // facing solid wall
      dist = Math.abs(d - R);
      const s = d < R ? -1 : 1; nx = s * b.x / d; ny = s * b.y / d;
    } else {                                             // facing the opening: only its two ends are solid
      const s = wrap(a - g.angle) < 0 ? -1 : 1, e = g.angle + s * g.half;
      const ex = Math.cos(e) * R, ey = Math.sin(e) * R;
      dist = Math.hypot(b.x - ex, b.y - ey) || 1e-9; rim = true;
      nx = (b.x - ex) / dist; ny = (b.y - ey) / dist;
    }
    if (dist < reach) {
      b.x += nx * (reach - dist); b.y += ny * (reach - dist);
      const vn = b.vx * nx + b.vy * ny;
      if (vn < 0) {
        b.vx -= 2 * vn * nx; b.vy -= 2 * vn * ny;
        if (!rim) {
          // the moving wall drags the ball a little; the ball nudges the wall back
          const surf = g.omega * R, vt = b.vx * -ny + b.vy * nx;
          b.vary(nx, ny, (-surf) * 0.03);
          g.omega += clamp(-vt * 0.12, -0.12, 0.12);
        } else b.setSpeed(b.speed);
        if (this.quiet <= 0) {
          this.quiet = 0.045;
          g.flash = 1; g.hitAngle = a; g.hitAge = 0; g.hitAmp = clamp(-vn, 0.2, 1.6);
          this.ev.strike({ angle: a, x: b.x / R, y: b.y / R, force: clamp(-vn / 1.6, 0.12, 1), ring: g, rim });
        }
      }
    }
    const d2 = Math.hypot(b.x, b.y);
    if (d2 >= R + reach - 1e-9) {
      const gone = this.rings.escape();
      this.ev.escape(gone, R, Math.atan2(b.y, b.x));
    }
  }
  /** Where the ball will meet the innermost ring, and when. */
  predict() {
    const b = this.ball, R = this.rings.radius(0) - CFG.ballR - CFG.wall;
    const A = b.vx * b.vx + b.vy * b.vy, B = b.x * b.vx + b.y * b.vy, C = b.x * b.x + b.y * b.y - R * R;
    const q = B * B - A * C; if (q < 0) return null;
    const t = (-B + Math.sqrt(q)) / A; if (t < 0) return null;
    return { t, angle: Math.atan2(b.y + b.vy * t, b.x + b.vx * t) };
  }
}
