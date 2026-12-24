import { Machine } from './dsp';
declare const sampleRate: number; declare const registerProcessor: any; declare const AudioWorkletProcessor: any;
class RainProcessor extends AudioWorkletProcessor {
  m = new Machine(sampleRate); c = 0;
  constructor() {
    super();
    (this as any).port.onmessage = (e: MessageEvent) => {
      const d = e.data, m = this.m;
      if (d.k === 'load') m.load(d.levels); else if (d.k === 'params') m.p = d.p;
      else if (d.k === 'play') m.playing = d.on; else if (d.k === 'seek') m.seek(d.pos);
    };
  }
  process(_i: Float32Array[][], o: Float32Array[][]) {
    this.m.process(o[0][0], o[0][1] || o[0][0]);
    if (++this.c % 8 === 0 && (this.m.playing || this.c % 40 === 0)) (this as any).port.postMessage([this.m.head, this.m.loops]);
    return true;
  }
}
class CaptureProcessor extends AudioWorkletProcessor {
  b = new Float32Array(1024); n = 0;
  process(i: Float32Array[][]) {
    const x = i[0] && i[0][0];
    if (x) for (let k = 0; k < x.length; k++) {
      this.b[this.n++] = x[k];
      if (this.n === 1024) { (this as any).port.postMessage(this.b); this.b = new Float32Array(1024); this.n = 0; }
    }
    return true;
  }
}
registerProcessor('rain', RainProcessor); registerProcessor('capture', CaptureProcessor);
