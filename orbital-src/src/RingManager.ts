import { CFG, SLOT, PALETTE, GOLD, TAU, clamp, difficulty } from './config';
export interface Ring {
  serial: number; angle: number; half: number; omega: number; drift: number; inertia: number;
  color: [number, number, number]; style: number; age: number; flash: number;
  hitAngle: number; hitAge: number; hitAmp: number;
}
/** Owns the rings. There are three at construction and every change is a swap, so there are always three. */
export class RingManager {
  rings: Ring[] = [];
  zoom = 1; private zoomVel = 0; private serial = 0;
  constructor(private rnd: () => number = Math.random) { this.reset(); }
  reset() {
    this.serial = 0; this.zoom = 1; this.zoomVel = 0; this.rings = [];
    for (let i = 0; i < CFG.ringCount; i++) this.rings.push(this.make());
  }
  private make(): Ring {
    const n = this.serial++, r = this.rnd;
    const width = difficulty(n).gap * CFG.ballR * 2;
    return {
      serial: n, angle: r() * TAU, half: Math.asin(clamp(width / 2 / SLOT[0], 0, 0.9)),
      omega: 0, drift: (n % 2 ? -1 : 1) * (0.1 + r() * 0.22), inertia: 0.8 + r() * 0.5,
      color: n % 7 === 6 ? GOLD : PALETTE[n % 4], style: n % 4, age: 0, flash: 0,
      hitAngle: 0, hitAge: 9, hitAmp: 0,
    };
  }
  radius(i: number) { return SLOT[i] * this.zoom; }
  /** Remove the innermost ring and add a new one outside the others. The view then eases outward. */
  escape(): Ring {
    const gone = this.rings.shift()!;
    this.rings.push(this.make());
    this.zoom *= CFG.ratio;
    return gone;
  }
  /** Returns the scale factor applied to the whole world in this step. */
  stepZoom(dt: number): number {
    const x = Math.log(this.zoom), k = 3.1;
    this.zoomVel += (-k * k * x - 2 * k * this.zoomVel) * dt;
    const f = Math.exp(this.zoomVel * dt);
    this.zoom *= f;
    return f;
  }
  /** finger: angular velocity of the drag, or null when nothing is touching. only: one slot, or -1 for all. */
  drive(dt: number, finger: number | null, only = -1) {
    this.rings.forEach((g, i) => {
      if (finger !== null && (only < 0 || only === i)) {
        g.omega += (finger - g.omega) * (1 - Math.exp(-dt * CFG.follow[i] / g.inertia));
      } else {
        g.omega += (g.drift - g.omega) * (1 - Math.exp(-dt / (CFG.coast[i] * g.inertia)));
      }
      g.omega = clamp(g.omega, -CFG.maxOmega, CFG.maxOmega);
      g.age += dt; g.hitAge += dt; g.flash *= Math.exp(-dt * 5);
    });
  }
  rotate(dt: number) { for (const g of this.rings) g.angle = (g.angle + g.omega * dt) % TAU; }
}
