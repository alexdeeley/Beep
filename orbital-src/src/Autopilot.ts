import { clamp, wrap } from './config';
import { PhysicsEngine } from './PhysicsEngine';
/** Steers the rings on the title screen, and in Drift when nobody has touched for a while. */
export class Autopilot {
  private patience = 2; private bounces = 0;
  constructor(private phys: PhysicsEngine, private rnd: () => number = Math.random) {}
  bounce() { this.bounces++; }
  escaped() { this.bounces = 0; this.patience = 2 + Math.floor(this.rnd() * 5); }
  steer(maxRate = 2.2): number | null {
    if (this.bounces < this.patience) return null;
    const p = this.phys.predict(); if (!p) return null;
    const g = this.phys.rings.rings[0];
    return clamp(wrap(p.angle - g.angle) / Math.max(0.12, p.t * 0.75), -maxRate, maxRate);
  }
}
