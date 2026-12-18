import { CFG, clamp } from './config';
export class BallController {
  x = 0; y = 0; vx = 0; vy = 0; speed = CFG.speed0;
  constructor(private rnd: () => number = Math.random) { this.reset(); }
  reset() {
    const a = this.rnd() * Math.PI * 2;
    this.x = this.y = 0; this.speed = CFG.speed0;
    this.vx = Math.cos(a) * this.speed; this.vy = Math.sin(a) * this.speed;
  }
  setSpeed(s: number) {
    this.speed = s; const m = Math.hypot(this.vx, this.vy) || 1;
    this.vx *= s / m; this.vy *= s / m;
  }
  /**
   * In a perfect circle a ball repeats the same angle for ever. Each bounce is nudged a few degrees
   * towards a fresh angle, which keeps the path varied and avoids long skims along the wall.
   */
  vary(nx: number, ny: number, drag: number) {
    const tx = -ny, ty = nx;
    const vn = this.vx * nx + this.vy * ny, vt = this.vx * tx + this.vy * ty;
    if (vn <= 0) return;
    const a = Math.atan2(vt, vn);
    const goal = (this.rnd() * 2 - 1) * 0.62;
    const b = clamp(a + clamp((goal - a) * 0.3, -0.13, 0.13) + clamp(drag, -0.12, 0.12), -1.25, 1.25);
    this.vx = (nx * Math.cos(b) + tx * Math.sin(b)) * this.speed;
    this.vy = (ny * Math.cos(b) + ty * Math.sin(b)) * this.speed;
  }
}
