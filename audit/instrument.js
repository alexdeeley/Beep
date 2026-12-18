// Injected before every page script. Records what the page does with audio, media devices and storage, and taps
// everything that is connected to the audio output so the audit can tell "an AudioContext exists" from "sound is being made".
(() => {
  if (window.__aud) return;
  const A = (window.__aud = { ctx: 0, resumed: 0, sources: 0, maxRms: 0, rmsSamples: 0, media: 0, gum: 0, worklets: 0, runningAtEnd: 0, tone: false });
  const analysers = [];
  const mk = (ctx) => {
    try { const an = ctx.createAnalyser(); an.fftSize = 1024; analysers.push(an); ctx.__an = an; return an; } catch { return null; }
  };
  for (const name of ['AudioContext', 'webkitAudioContext']) {
    const C = window[name];
    if (!C) continue;
    window[name] = new Proxy(C, { construct(t, a, nt) { A.ctx++; return Reflect.construct(t, a, nt); } });
  }
  const oc = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dest, ...rest) {
    const res = oc.call(this, dest, ...rest);
    try {
      if (dest && this.context && dest === this.context.destination) {
        const an = this.context.__an || mk(this.context);
        if (an) oc.call(this, an);
      }
    } catch { /* tap is best effort */ }
    return res;
  };
  const rs = AudioScheduledSourceNode.prototype.start;
  AudioScheduledSourceNode.prototype.start = function (...a) { A.sources++; return rs.apply(this, a); };
  const res = BaseAudioContext.prototype.resume || AudioContext.prototype.resume;
  if (AudioContext.prototype.resume) { const r0 = AudioContext.prototype.resume; AudioContext.prototype.resume = function (...a) { A.resumed++; return r0.apply(this, a); }; }
  const pl = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...a) { A.media++; return pl.apply(this, a); };
  if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
    const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (...a) => { A.gum++; return g(...a); };
  }
  setInterval(() => {
    const buf = new Float32Array(1024);
    for (const an of analysers) {
      try {
        an.getFloatTimeDomainData(buf);
        let s = 0; for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
        const rms = Math.sqrt(s / buf.length);
        A.rmsSamples++;
        if (rms > A.maxRms) A.maxRms = rms;
      } catch { /* closed context */ }
    }
  }, 80);
  window.addEventListener('load', () => { A.tone = !!window.Tone; });
})();
