import { Machine, Params, buildLevels, prepare } from './dsp';
declare const WORKLET_SRC: string;
export const MAX_SECS = 10;
export interface Sound { src: Float32Array; levels: Float32Array[]; sr: number; len: number; env: Float32Array; envHop: number; }

function envelope(x: Float32Array, hop: number) {
  const n = Math.ceil(x.length / hop), e = new Float32Array(n); let mx = 1e-4;
  for (let i = 0; i < n; i++) {
    let s = 0, c = 0; for (let k = i * hop; k < Math.min(x.length, (i + 1) * hop); k += 2) { s += x[k] * x[k]; c++; }
    e[i] = Math.sqrt(s / Math.max(1, c)); mx = Math.max(mx, e[i]);
  }
  for (let i = 0; i < n; i++) e[i] = Math.pow(e[i] / mx, 0.7);
  return e;
}
const setSession = (t: string) => { try { (navigator as any).audioSession.type = t; } catch { /* older browsers */ } };

export class Engine {
  ctx: AudioContext | null = null; sound: Sound | null = null; playing = false; recording = false;
  params!: Params; volume = 0.8;
  anL: AnalyserNode | null = null; anR: AnalyserNode | null = null;
  recSamples = 0; recLevel = 0; recPeaks: number[] = [];
  onRecordEnd: ((raw: Float32Array | null) => void) | null = null;
  onSuspend: (() => void) | null = null;
  private node: AudioNode | null = null; private port: MessagePort | null = null; private local: Machine | null = null;
  private gain!: GainNode; private useWorklet = false; private building: Promise<void> | null = null;
  private est = 0; private estAt = 0; private shown = 0; private shownAt = 0;
  private stream: MediaStream | null = null; private recNodes: AudioNode[] = []; private chunks: Float32Array[] = [];

  /** Must be called from a tap: iOS only lets sound start from a gesture. */
  async ensure() {
    if (!this.ctx) {
      setSession('playback');
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      this.ctx = new AC({ latencyHint: 'interactive' });
      const c = this.ctx!;
      // a one-sample blip inside the gesture unlocks output on iOS
      const b = c.createBufferSource(); b.buffer = c.createBuffer(1, 1, c.sampleRate); b.connect(c.destination); b.start();
      c.onstatechange = () => { if (c.state !== 'running' && this.playing) this.onSuspend?.(); };
      this.building = this.build();
    }
    const resumed = this.resume();
    await this.building; await resumed;
  }
  private async resume() {
    const c = this.ctx!;
    if (c.state !== 'running') await Promise.race([c.resume().catch(() => {}), new Promise((r) => setTimeout(r, 1200))]);
  }
  private async build() {
    const c = this.ctx!;
    this.gain = c.createGain(); this.gain.gain.value = this.volume * this.volume; this.gain.connect(c.destination);
    const sp = c.createChannelSplitter(2); this.gain.connect(sp);
    this.anL = c.createAnalyser(); this.anR = c.createAnalyser(); this.anL.fftSize = this.anR.fftSize = 1024;
    sp.connect(this.anL, 0); sp.connect(this.anR, 1);
    try {
      const url = URL.createObjectURL(new Blob([WORKLET_SRC], { type: 'application/javascript' }));
      await Promise.race([c.audioWorklet.addModule(url), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 2500))]);
      URL.revokeObjectURL(url);
      const n = new AudioWorkletNode(c, 'rain', { numberOfInputs: 0, outputChannelCount: [2] });
      n.port.onmessage = (e) => this.mark(e.data[0], e.data[1]);
      this.node = n; this.port = n.port; this.useWorklet = true;
    } catch {
      // fallback for browsers or pages where worklets are blocked: same engine, main thread
      const n = c.createScriptProcessor(2048, 1, 2), m = new Machine(c.sampleRate); this.local = m;
      n.onaudioprocess = (e) => { m.process(e.outputBuffer.getChannelData(0), e.outputBuffer.getChannelData(1)); this.mark(m.head, m.loops); };
      this.node = n;
    }
    this.node.connect(this.gain);
    this.setParams(this.params);
  }
  private mark(head: number, loops: number) {
    if (!this.sound) return;
    this.est = loops * this.sound.len + head; this.estAt = performance.now();
  }
  private send(d: any) {
    if (this.port) this.port.postMessage(d);
    else if (this.local) {
      const m = this.local;
      if (d.k === 'load') m.load(d.levels); else if (d.k === 'params') m.p = d.p;
      else if (d.k === 'play') m.playing = d.on; else m.seek(d.pos);
    }
  }
  rate() { return this.params.original ? 1 : this.params.speed; }
  /** Smooth, unwrapped playhead in source samples, matched to what is being heard. */
  position(): number {
    if (!this.sound || !this.ctx) return 0;
    const now = performance.now(), v = (this.playing ? this.rate() : 0) * this.sound.sr / 1000;
    const lat = ((this.ctx as any).outputLatency || this.ctx.baseLatency || 0) * 1000;
    const target = Math.max(0, this.est + v * (Math.min(150, now - this.estAt) - lat));
    const guess = this.shown + v * Math.min(100, now - this.shownAt), err = target - guess;
    this.shown = Math.abs(err) > 0.25 * this.sound.sr ? target : guess + err * 0.08;
    this.shownAt = now;
    return this.shown;
  }
  setParams(p: Params) { this.params = p; this.send({ k: 'params', p }); }
  setVolume(v: number) { this.volume = v; if (this.ctx && this.gain) this.gain.gain.setTargetAtTime(v * v, this.ctx.currentTime, 0.02); }
  play(on: boolean) { this.playing = on; this.send({ k: 'play', on }); }
  seek(pos: number) { this.send({ k: 'seek', pos }); }
  load(raw: Float32Array): boolean {
    const sr = this.ctx!.sampleRate, src = prepare(raw.subarray(0, Math.floor(MAX_SECS * sr)), sr);
    if (src.length < sr * 0.15) return false;
    const levels = buildLevels(src), envHop = Math.floor(sr * 0.006);
    this.sound = { src, levels, sr, len: src.length, env: envelope(src, envHop), envHop };
    this.est = this.shown = 0;
    this.send({ k: 'load', levels });
    return true;
  }
  clear() { this.play(false); this.sound = null; this.send({ k: 'load', levels: null }); }
  async loadFile(f: File): Promise<boolean> {
    await this.ensure();
    const ab = await f.arrayBuffer();
    const buf = await new Promise<AudioBuffer>((ok, no) => this.ctx!.decodeAudioData(ab, ok, no));
    const x = new Float32Array(Math.min(buf.length, MAX_SECS * buf.sampleRate));
    for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < x.length; i++) x[i] += d[i] / buf.numberOfChannels; }
    return this.load(x);
  }

  async record() {
    await this.ensure();
    this.play(false); // never let the speakers feed the microphone
    if (!navigator.mediaDevices?.getUserMedia) { const e = new Error('no mic api'); e.name = 'Insecure'; throw e; }
    setSession('play-and-record');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch (e) { setSession('playback'); throw e; }
    this.stream = stream;
    await this.resume();
    const c = this.ctx!, src = c.createMediaStreamSource(stream), mute = c.createGain(); mute.gain.value = 0;
    this.chunks = []; this.recSamples = 0; this.recPeaks = []; this.recLevel = 0;
    const max = Math.floor(MAX_SECS * c.sampleRate);
    const take = (b: Float32Array) => {
      if (!this.recording) return;
      this.chunks.push(b); this.recSamples += b.length;
      let p = 0; for (let i = 0; i < b.length; i++) p = Math.max(p, Math.abs(b[i]));
      this.recPeaks.push(p); this.recLevel = p;
      if (this.recSamples >= max) this.stopRecord();
    };
    let cap: AudioNode;
    if (this.useWorklet) { const n = new AudioWorkletNode(c, 'capture'); n.port.onmessage = (e) => take(e.data); cap = n; }
    else { const n = c.createScriptProcessor(1024, 1, 1); n.onaudioprocess = (e) => take(e.inputBuffer.getChannelData(0).slice()); cap = n; }
    src.connect(cap); cap.connect(mute); mute.connect(c.destination);
    this.recNodes = [src, cap, mute];
    stream.getTracks().forEach((t) => { t.onended = () => this.stopRecord(); });
    this.recording = true;
  }
  stopRecord() {
    if (!this.recording) return;
    this.recording = false;
    this.stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); }); this.stream = null;
    this.recNodes.forEach((n) => { n.disconnect(); if ((n as any).port) (n as any).port.onmessage = null; if ((n as any).onaudioprocess) (n as any).onaudioprocess = null; });
    this.recNodes = [];
    setSession('playback');
    const raw = new Float32Array(this.recSamples); let o = 0;
    for (const b of this.chunks) { raw.set(b, o); o += b.length; }
    this.chunks = [];
    this.onRecordEnd?.(raw.length ? raw : null);
  }
}
