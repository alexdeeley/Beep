/** Signal path: buses, reverb, delay, chorus and the safety stage that keeps peaks under full scale. */
export class AudioMixer {
  master: GainNode; music: GainNode; strikes: GainNode; pad: GainNode; padFilter: BiquadFilterNode; padPan: StereoPannerNode;
  keys: GainNode; keysFilter: BiquadFilterNode; low: GainNode; reverb: GainNode; delay: GainNode;
  private lfo: OscillatorNode; private chorusDepth: GainNode; private dl: DelayNode; private dr: DelayNode;
  constructor(public ctx: BaseAudioContext) {
    const g = (v: number, to?: AudioNode) => { const n = ctx.createGain(); n.gain.value = v; if (to) n.connect(to); return n; };
    const filt = (type: BiquadFilterType, f: number, to: AudioNode, q = 0.5) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; n.connect(to); return n; };
    // output: gentle glue, then a soft ceiling
    const shape = ctx.createWaveShaper(), curve = new Float32Array(2049);
    for (let i = 0; i < 2049; i++) { const x = i / 1024 - 1, a = Math.abs(x); curve[i] = Math.sign(x) * (a < 0.6 ? a : 0.6 + 0.36 * Math.tanh((a - 0.6) / 0.36)); }
    shape.curve = curve; shape.connect(ctx.destination);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -15; comp.knee.value = 14; comp.ratio.value = 3.2; comp.attack.value = 0.012; comp.release.value = 0.28;
    comp.connect(shape);
    const air = ctx.createBiquadFilter(), body = ctx.createBiquadFilter();
    air.type = 'highshelf'; air.frequency.value = 2400; air.gain.value = 5.5; body.type = 'lowshelf'; body.frequency.value = 110; body.gain.value = -2.5;
    air.connect(body); body.connect(comp);
    this.master = g(0.0001, air);
    this.music = g(0.8, this.master); this.strikes = g(0.8, this.master);
    // reverb, shared
    const conv = ctx.createConvolver(); conv.normalize = false; conv.buffer = this.hall(4.6);
    const ret = g(0.9, this.master); conv.connect(filt('highpass', 150, ret));
    const pre = ctx.createDelay(0.1); pre.delayTime.value = 0.024; pre.connect(conv);
    this.reverb = g(1, pre);
    // ping-pong delay in time with the music
    this.delay = g(1); this.dl = ctx.createDelay(2); this.dr = ctx.createDelay(2);
    const tone = filt('lowpass', 2600, this.dl), fb = g(0.36, tone), mg = ctx.createChannelMerger(2);
    this.delay.connect(tone); this.dl.connect(this.dr); this.dr.connect(fb);
    this.dl.connect(mg, 0, 0); this.dr.connect(mg, 0, 1);
    const dret = g(0.42, this.master); mg.connect(dret); mg.connect(g(0.2, this.reverb));
    this.tempo(72, 0);
    // pad: filter -> chorus -> pan
    this.padPan = ctx.createStereoPanner(); this.padPan.connect(this.music); this.padPan.connect(g(0.34, this.reverb));
    const dry = g(0.75, this.padPan), merge = ctx.createChannelMerger(2); merge.connect(g(0.5, this.padPan));
    this.padFilter = filt('lowpass', 700, dry, 0.4);
    this.lfo = ctx.createOscillator(); this.lfo.frequency.value = 0.23; this.chorusDepth = g(0.0028); this.lfo.connect(this.chorusDepth);
    const inv = g(-1); this.chorusDepth.connect(inv);
    [[0.017, this.chorusDepth], [0.023, inv]].forEach(([t, d], i) => {
      const n = ctx.createDelay(0.1); n.delayTime.value = t as number; (d as GainNode).connect(n.delayTime);
      this.padFilter.connect(n); n.connect(merge, 0, i);
    });
    this.lfo.start();
    this.pad = g(1, this.padFilter);
    this.keys = g(1); this.keysFilter = filt('lowpass', 6000, this.music, 0.3); this.keys.connect(this.keysFilter);
    this.low = g(1, this.music);
  }
  tempo(bpm: number, t: number) {
    const d = 60 / bpm * 0.75;
    this.dl.delayTime.setTargetAtTime(d, t, 0.4); this.dr.delayTime.setTargetAtTime(d, t, 0.4);
  }
  /** A synthetic hall: dense noise that darkens as it fades. */
  private hall(sec: number) {
    const sr = this.ctx.sampleRate, n = Math.floor(sr * sec), buf = this.ctx.createBuffer(2, n, sr);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c); let lp = 0, e = 0, seed = 7919 * (c + 1);
      for (let i = 0; i < n; i++) {
        seed = (seed * 16807) % 2147483647;
        const t = i / sr, x = seed / 1073741823.5 - 1;
        const k = 0.8 * Math.exp(-t * 0.8) + 0.07; lp += (x - lp) * k;
        const a = Math.min(1, t / 0.035) * Math.exp(-t * 1.45) * Math.min(1, (sec - t) * 2);
        d[i] = lp * a; e += d[i] * d[i];
      }
      const s = 1 / Math.sqrt(e) * 0.8; for (let i = 0; i < n; i++) d[i] *= s;
    }
    return buf;
  }
  levels(music: number, strikes: number, muted: boolean, t: number) {
    this.music.gain.setTargetAtTime(music * music * 1.25, t, 0.05);
    this.strikes.gain.setTargetAtTime(strikes * strikes * 1.25, t, 0.05);
    this.master.gain.setTargetAtTime(muted ? 0 : 0.85, t, 0.08);
  }
}
