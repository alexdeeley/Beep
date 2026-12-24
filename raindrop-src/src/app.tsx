import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Params, POUR, Mode, Texture, demoSound, freezePos, tap } from './dsp';
import { Engine, MAX_SECS } from './engine';
import { Viz } from './viz';

const DEF: Params = { bottles: 64, speed: 1, pitch: 0, texture: 1, mode: 0, tape: false, ring: 0.12, width: 0.25, original: false };
const engine = new Engine(); engine.params = DEF;
type Status = 'empty' | 'asking' | 'recording' | 'working' | 'ready';
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const speedText = (s: number) => (s >= 1.995 ? s.toFixed(1) : s.toFixed(2)).replace(/\.?0+$/, '') + '\u00d7';
const pitchText = (p: number) => (p > 0 ? '+' : p < 0 ? '\u2212' : '') + Math.abs(p);

interface SliderProps {
  name: string; value: number; min: number; max: number; color: string; text: string; unit: string; ticks: [number, string][];
  snap: (v: number) => number; step: (v: number, d: number) => number; set: (v: number) => void; locked: boolean; origin?: number; small?: boolean;
}
/** Drag anywhere on the tube. Vertical swipes still scroll the page and never change a value. */
function Slider(p: SliderProps) {
  const ref = useRef<HTMLDivElement>(null), st = useRef<{ x: number; y: number; live: boolean } | null>(null);
  const at = (x: number) => { const r = ref.current!.getBoundingClientRect(), pad = 26; p.set(p.snap(p.min + clamp((x - r.left - pad) / (r.width - pad * 2), 0, 1) * (p.max - p.min))); };
  const u = (p.value - p.min) / (p.max - p.min), o = p.origin === undefined ? 0 : (p.origin - p.min) / (p.max - p.min);
  const X = (q: number) => `calc(26px + (100% - 52px) * ${q})`;
  const nudge = (d: number) => { if (!p.locked) p.set(p.step(p.value, d)); };
  return (
    <div className={'slider' + (p.small ? ' small' : '') + (p.locked ? ' locked' : '')} style={{ ['--c' as any]: p.color }}>
      <div className="shead">
        <span className="sname">{p.name}</span>
        <span className="sval">{p.text}<small>{p.unit}</small></span>
        {!p.small && <span className="steps"><button aria-label={`${p.name}: less`} disabled={p.locked} onClick={() => nudge(-1)}>{'\u2212'}</button><button aria-label={`${p.name}: more`} disabled={p.locked} onClick={() => nudge(1)}>+</button></span>}
      </div>
      <div className="tube" ref={ref} role="slider" tabIndex={0} aria-label={p.name} aria-valuemin={p.min} aria-valuemax={p.max} aria-valuenow={Math.round(p.value * 100) / 100} aria-valuetext={`${p.text} ${p.unit}`} aria-disabled={p.locked}
        onKeyDown={(e) => { const d = ({ ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 } as any)[e.key]; if (d) { e.preventDefault(); nudge(d); } }}
        onPointerDown={(e) => { if (p.locked) return; st.current = { x: e.clientX, y: e.clientY, live: e.pointerType === 'mouse' }; ref.current!.setPointerCapture(e.pointerId); if (st.current.live) at(e.clientX); }}
        onPointerMove={(e) => { const s = st.current; if (!s) return; if (!s.live && Math.abs(e.clientX - s.x) > 4) s.live = true; if (s.live) at(e.clientX); }}
        onPointerUp={(e) => { if (st.current && !st.current.live) at(e.clientX); st.current = null; }} onPointerCancel={() => { st.current = null; }}>
        <i className="fill" style={{ left: o === 0 ? 0 : X(Math.min(o, u)), width: o === 0 ? X(u) : `calc((100% - 52px) * ${Math.abs(u - o)})` }} />
        <i className="thumb" style={{ left: X(u) }} />
      </div>
      {p.ticks.length > 0 && <div className="ticks">{p.ticks.map(([v, l]) => (
        <button key={l} disabled={p.locked} className={Math.abs(v - p.value) < 1e-3 ? 'on' : ''} style={{ left: X((v - p.min) / (p.max - p.min)) }} onClick={() => p.set(v)} aria-label={`${p.name} ${l}`}>{l}</button>))}</div>}
    </div>);
}
function Choice<T,>(p: { name: string; value: T; opts: [T, string][]; set: (v: T) => void; locked?: boolean; note: string }) {
  return (<div className="choice" role="group" aria-label={p.name}><div className="sname">{p.name}</div>
    <div className="seg">{p.opts.map(([v, l]) => <button key={l} aria-pressed={v === p.value} disabled={p.locked} onClick={() => p.set(v)}>{l}</button>)}</div>
    <p>{p.note}</p></div>);
}

function drawWave(cv: HTMLCanvasElement, s: Params, color = '#00eeff') {
  const r = cv.getBoundingClientRect(), d = Math.min(3, devicePixelRatio || 1), W = Math.round(r.width * d), H = Math.round(r.height * d);
  if (!W) return; if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const g = cv.getContext('2d')!; g.clearRect(0, 0, W, H); const mid = H / 2, bw = Math.max(2, Math.round(1.5 * d)), n = Math.floor(W / (bw * 1.5));
  if (engine.recording) {
    const tot = (MAX_SECS * engine.ctx!.sampleRate) / 1024; g.fillStyle = '#fff';
    engine.recPeaks.forEach((v, i) => { const h = Math.max(d, Math.min(1, v * 1.6) * mid * 0.95); g.fillRect((i / tot) * W, mid - h, Math.max(1, W / tot - 0.3 * d), h * 2); }); return;
  }
  const a = engine.sound; if (!a) return;
  for (let i = 0; i < n; i++) {
    const p0 = (i / n) * a.len, w = a.len / n; let o = 0, m = 0;
    for (let k = 0; k < 90; k++) o = Math.max(o, Math.abs(a.src[(p0 + (k * w) / 90) | 0]));
    for (let k = 0; k < 44; k++) { let q = p0 + (k * w) / 44; if (s.mode === 1) q = freezePos(q, a.len, s.bottles, a.sr); m = Math.max(m, Math.abs(tap(a.levels, a.len, s.mode === 1 ? 512 : s.bottles, s.texture, 0, q))); }
    g.fillStyle = '#fff'; const h1 = Math.max(d, o * (mid - d)); g.fillRect((i * W) / n, mid - d - h1, bw, h1);
    g.fillStyle = color; const h2 = Math.max(d, Math.min(1, m) * (mid - d)); g.fillRect((i * W) / n, mid + d, bw, h2);
  }
}

function App() {
  const [s, setS] = useState<Params>(DEF), [status, setStatus] = useState<Status>('empty'), [playing, setPlaying] = useState(false);
  const [hold, setHold] = useState(false), [vol, setVol] = useState(0.8), [msg, setMsg] = useState(''), [left, setLeft] = useState(MAX_SECS), [stereo, setStereo] = useState(false);
  const [rev, setRev] = useState(0), [secs, setSecs] = useState(0);
  const cv = useRef<HTMLCanvasElement>(null), wv = useRef<HTMLCanvasElement>(null), ph = useRef<HTMLDivElement>(null), sc = useRef<HTMLCanvasElement>(null), file = useRef<HTMLInputElement>(null);
  const up = useCallback((q: Partial<Params>) => setS((o) => ({ ...o, ...q })), []);
  const busy = status === 'recording' || status === 'working' || status === 'asking', ready = status === 'ready';

  useEffect(() => { engine.setParams(s); }, [s]);
  useEffect(() => { engine.setVolume(vol); }, [vol]);
  useEffect(() => {
    const v = new Viz(cv.current!, engine);
    v.onFrame = (f) => { if (ph.current) ph.current.style.transform = `translateX(${f * (wv.current?.clientWidth || 0)}px)`; };
    return () => v.destroy();
  }, []);
  useEffect(() => { let id = requestAnimationFrame(() => wv.current && drawWave(wv.current, s)); return () => cancelAnimationFrame(id); }, [s.bottles, s.texture, s.mode, rev, status]);
  useEffect(() => { const f = () => setRev((r) => r + 1); addEventListener('resize', f); return () => removeEventListener('resize', f); }, []);

  const start = (on: boolean) => { engine.play(on); setPlaying(on); };
  const accept = (ok: boolean) => {
    if (!ok) { setStatus(engine.sound ? 'ready' : 'empty'); setMsg('That was too short to pour. Record for at least a quarter of a second.'); return; }
    setSecs(engine.sound!.len / engine.sound!.sr); setStatus('ready'); setRev((r) => r + 1); start(true);
  };
  useEffect(() => {
    engine.onRecordEnd = (raw) => { setStatus('working'); setTimeout(() => {
      if (raw) { let p = 0; for (let i = 0; i < raw.length; i += 3) p = Math.max(p, Math.abs(raw[i])); if (p < 0.0008) { setStatus(engine.sound ? 'ready' : 'empty'); setMsg('The microphone sent only silence. Check that no other app is using it, then record again.'); return; } }
      accept(!!raw && engine.load(raw)); }, 40); };
    engine.onSuspend = () => { engine.play(false); setPlaying(false); };
    const vis = () => { if (document.hidden) { engine.stopRecord(); engine.play(false); setPlaying(false); } };
    document.addEventListener('visibilitychange', vis); return () => document.removeEventListener('visibilitychange', vis);
  }, []);
  useEffect(() => {
    if (status !== 'recording') return;
    const id = setInterval(() => { setLeft(Math.max(0, MAX_SECS - engine.recSamples / engine.ctx!.sampleRate)); wv.current && drawWave(wv.current, engine.params); }, 80);
    return () => clearInterval(id);
  }, [status]);
  useEffect(() => {
    if (!stereo) return; let id = 0; const a = new Float32Array(1024), b = new Float32Array(1024);
    const f = () => {
      id = requestAnimationFrame(f); const c = sc.current; if (!c) return; const d = Math.min(2, devicePixelRatio), W = c.clientWidth, H = c.clientHeight;
      if (c.width !== Math.round(W * d)) { c.width = Math.round(W * d); c.height = Math.round(H * d); }
      const g = c.getContext('2d')!; g.setTransform(d, 0, 0, d, 0, 0); g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(0, 0, W, H);
      if (!engine.anL) return; engine.anL.getFloatTimeDomainData(a); engine.anR!.getFloatTimeDomainData(b);
      const k = H * 0.62; g.strokeStyle = '#ff32c8'; g.lineWidth = 1.5; g.beginPath();
      for (let i = 0; i < 1024; i += 2) { const x = W / 2 + (b[i] - a[i]) * k * 1.6, y = H / 2 - (a[i] + b[i]) * 0.5 * k; i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke();
      g.fillStyle = '#fff'; g.font = '700 18px system-ui'; g.fillText('L', 10, H / 2 + 6); g.fillText('R', W - 22, H / 2 + 6);
    }; f(); return () => cancelAnimationFrame(id);
  }, [stereo]);

  const record = async () => {
    if (status === 'recording') { engine.stopRecord(); return; }
    if (busy) return;
    setMsg(''); setPlaying(false); setStatus('asking');
    try { await engine.record(); setLeft(MAX_SECS); setStatus('recording'); }
    catch (e: any) {
      setStatus(engine.sound ? 'ready' : 'empty');
      setMsg(e?.name === 'NotAllowedError' ? 'Microphone access is off. Allow it for this page in your browser settings, then tap Record again. You can also open an audio file.'
        : e?.name === 'NotFoundError' ? 'No microphone found. Connect one, or open an audio file.'
        : e?.name === 'Insecure' ? 'Browsers only allow the microphone on https pages. Open this page from an https address to record, or use the demo sound or an audio file here.'
        : 'The microphone could not start. Close other apps that may be using it, then tap Record again.');
    }
  };
  const demo = async () => { if (busy) return; setMsg(''); setStatus('working'); try { await engine.ensure(); accept(engine.load(demoSound(engine.ctx!.sampleRate))); } catch { setStatus('empty'); setMsg('Sound could not start in this browser. Try opening the page in Safari or Chrome.'); } };
  const open = async (f?: File) => { if (!f || busy) return; setMsg(''); setStatus('working'); engine.play(false); setPlaying(false); try { accept(await engine.loadFile(f)); } catch { setStatus(engine.sound ? 'ready' : 'empty'); setMsg('That file could not be read as audio. Try an MP3, M4A or WAV.'); } };
  const toggle = async () => { if (!ready) return; const on = !engine.playing; if (on) await engine.ensure(); start(on); };
  const restart = async () => { if (!ready) return; await engine.ensure(); engine.seek(0); start(true); };
  const clear = () => { engine.clear(); setPlaying(false); setStatus('empty'); setMsg(''); setRev((r) => r + 1); };
  const reset = () => setS((o) => ({ ...DEF, original: o.original }));
  const random = () => {
    const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)], few = Math.random() < 0.65;
    up({ bottles: Math.round(Math.pow(2, few ? 1 + Math.random() * 5 : 6 + Math.random() * 3)), speed: pick([0.25, 0.35, 0.5, 0.5, 0.7, 1, 1, 1.4, 2, 3, 4]), pitch: pick([-24, -19, -12, -12, -7, -5, 0, 0, 3, 5, 7, 12, 12, 19, 24]),
      texture: pick([0, 1, 1, 1, 2]) as Texture, mode: pick([0, 0, 1]) as Mode, ring: Math.round(Math.random() * 60) / 100, width: Math.round(Math.random() * 80) / 100, original: false });
  };
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.code === 'Space' && !(e.target as HTMLElement).closest('button')) { e.preventDefault(); toggle(); } }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); });

  const sr = engine.sound?.sr || engine.ctx?.sampleRate || 48000, dur = secs || 10;
  const hz = s.mode === 0 ? (s.bottles * sr) / POUR : s.bottles / dur, keep = POUR / s.bottles;
  const hzText = hz >= 1000 ? Math.round(hz).toLocaleString('en-US') : hz >= 100 ? hz.toFixed(0) : hz.toFixed(1);
  const lb = Math.log2(s.bottles), ls = Math.log2(s.speed);
  const bset = (v: number) => up({ bottles: clamp(Math.round(Math.pow(2, v)), 1, 512) });
  const near = (v: number, w: number, pts: number[]) => { const q = pts.find((k) => Math.abs(k - v) < w); return q === undefined ? v : q; };
  const plural = s.bottles === 1 ? 'bottle' : 'bottles';

  return (<div className="app">
    <section className="stage">
      <div className="read"><h1>Raindrop Machine</h1><div aria-live="off"><b>{s.bottles}</b> {plural}<span className="gap" /><b>{hzText}</b> Hz</div></div>
      <div className="glass"><canvas ref={cv} role="img" aria-label={`${s.bottles} ${plural} filling with samples of your recording`} />
        {status === 'empty' && <div className="over"><p className="lead">Record up to 10 seconds. Pour it through the bottles.</p>
          <button className="bigrec" onClick={record}><i />Record</button>
          <div className="alt"><button onClick={demo}>Play a demo sound</button><button onClick={() => file.current!.click()}>Open an audio file</button></div></div>}
        {status === 'recording' && <div className="count" role="timer"><span>{left.toFixed(1)}</span><em>seconds left</em></div>}
        {(status === 'asking' || status === 'working') && <div className="count"><em>{status === 'asking' ? 'Waiting for the microphone' : 'Filling the machine'}</em></div>}
        {s.original && ready && <div className="flag">Hearing the original</div>}
      </div>
      <div className={'wave' + (ready ? ' live' : '')} onPointerDown={(e) => { if (!ready) return; const r = e.currentTarget.getBoundingClientRect(); engine.seek(clamp((e.clientX - r.left) / r.width, 0, 0.999) * engine.sound!.len); }}>
        <canvas ref={wv} aria-label="Waveform. Original above, machine below. Tap to jump." role="img" />
        {ready && <><div className="ph" ref={ph} /><span className="wl a">Original</span><span className="wl b">Machine</span></>}
      </div>
    </section>
    <section className="panel">
      {msg && <div className="msg" role="alert">{msg}<button onClick={() => setMsg('')}>Close</button></div>}
      <Slider name="Bottles" color="#00eeff" value={lb} min={0} max={9} text={String(s.bottles)} unit={plural} locked={hold} set={bset} snap={(v) => near(v, 0.09, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9])}
        step={(_, d) => Math.log2(clamp(s.bottles + d, 1, 512))} ticks={[1, 4, 8, 16, 32, 64, 128, 256, 512].map((n) => [Math.log2(n), String(n)])} />
      <Slider name="Speed" color="#ff821e" value={ls} min={-2} max={2} origin={0} text={speedText(s.speed)} unit="" locked={hold} set={(v) => up({ speed: Math.pow(2, clamp(v, -2, 2)) })} snap={(v) => near(v, 0.07, [-2, -1, 0, 1, 2])}
        step={(v, d) => Math.round((v + d * 0.1) * 10) / 10} ticks={[[-2, '0.25\u00d7'], [-1, '0.5\u00d7'], [0, '1\u00d7'], [1, '2\u00d7'], [2, '4\u00d7']]} />
      <Slider name="Pitch" color="#ff32c8" value={s.pitch} min={-24} max={24} origin={0} text={pitchText(s.pitch)} unit={Math.abs(s.pitch) === 1 ? 'semitone' : 'semitones'} locked={hold} set={(v) => up({ pitch: clamp(v, -24, 24) })} snap={(v) => Math.round(v)}
        step={(v, d) => v + d} ticks={[[-24, '\u221224'], [-12, '\u221212'], [0, '0'], [12, '+12'], [24, '+24']]} />
      <div className="acts"><button disabled={hold} onClick={reset}>Reset</button><button disabled={hold} onClick={random}>Randomize</button><button className="hold" aria-pressed={hold} onClick={() => setHold(!hold)}>{hold ? 'Held' : 'Hold'}</button></div>
      <Choice name="Pour" locked={hold} value={s.mode} set={(mode) => up({ mode: mode as Mode })} opts={[[0, 'Rapid refills'], [1, 'One long pour']]}
        note={s.mode === 0 ? `The bottles refill ${Math.round(sr / POUR)} times a second. Each refill, every bottle catches one sample. ${s.bottles} ${plural} \u00d7 ${(sr / POUR).toFixed(sr % POUR ? 2 : 0)} = ${hzText} samples a second. ${keep <= 1.001 ? 'That catches every sample in the recording.' : `That keeps 1 sample in every ${keep >= 10 ? Math.round(keep) : Number(keep.toFixed(1))}; the rest fall between the bottles.`}`
          : `The bottles fill once across the whole recording. Each catches one short droplet and holds it until the next: ${s.bottles} ${plural} over ${dur.toFixed(1)} seconds, a new one every ${(dur / s.bottles).toFixed(dur / s.bottles < 0.1 ? 3 : 2)} seconds.`} />
      <Choice name="Texture" locked={hold} value={s.texture} set={(texture) => up({ texture: texture as Texture })} opts={[[0, 'Smooth'], [1, 'Steps'], [2, 'Crushed']]}
        note={['Filters first, then draws a curve between bottles. No digital grit. Below 8 bottles only deep rumble survives.', 'Holds each bottle\u2019s value until the next. Raw stair-step digital sound.', 'Stair-steps, plus fewer loudness levels as bottles are removed.'][s.texture]} />
      <Choice name="When speed changes" locked={hold} value={s.tape} set={(tape) => up({ tape })} opts={[[false, 'Keep pitch'], [true, 'Like tape']]}
        note={s.tape ? 'Slower also means lower, like a tape reel. The pitch slider adds to that.' : 'Speed changes only the length. Pitch stays where its slider is.'} />
      <Slider small name="Bottle ring" color="#a050ff" value={s.ring} min={0} max={1} text={String(Math.round(s.ring * 100))} unit="%" locked={hold} set={(ring) => up({ ring: clamp(ring, 0, 1) })} snap={(v) => v} step={(v, d) => v + d * 0.05} ticks={[]} />
      <Slider small name="Stereo drift" color="#468cff" value={s.width} min={0} max={1} text={String(Math.round(s.width * 100))} unit="%" locked={hold} set={(width) => up({ width: clamp(width, 0, 1) })} snap={(v) => v} step={(v, d) => v + d * 0.05} ticks={[]} />
      <Slider small name="Volume" color="#ffffff" value={vol} min={0} max={1} text={String(Math.round(vol * 100))} unit="%" locked={false} set={(v) => setVol(clamp(v, 0, 1))} snap={(v) => v} step={(v, d) => v + d * 0.05} ticks={[]} />
      <div className="acts two"><button aria-pressed={stereo} onClick={() => setStereo(!stereo)}>{stereo ? 'Hide stereo view' : 'Show stereo view'}</button><button disabled={busy} onClick={() => file.current!.click()}>Open an audio file</button></div>
      {stereo && <canvas className="scope" ref={sc} role="img" aria-label="Stereo view, left and right" />}
      {ready && <div className="acts one"><button onClick={clear}>Clear this recording</button></div>}
      <p className="foot">Your recording stays in this page. Nothing is uploaded or saved. No sound on iPhone? Turn off silent mode.</p>
    </section>
    <nav className="bar">
      <button className={'rec' + (status === 'recording' ? ' on' : '')} disabled={status === 'asking' || status === 'working'} onClick={record}><i /><span>{status === 'recording' ? 'Stop' : 'Record'}</span></button>
      <button className="play" disabled={!ready} onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>{playing ? <svg viewBox="0 0 24 24"><path d="M5 4h5v16H5zM14 4h5v16h-5z" /></svg> : <svg viewBox="0 0 24 24"><path d="M6 3l15 9-15 9z" /></svg>}</button>
      <button disabled={!ready} onClick={restart} aria-label="Restart"><svg viewBox="0 0 24 24"><path d="M4 4h4v16H4zM21 4v16L9 12z" /></svg></button>
      <div className="seg ab" role="group" aria-label="Compare"><button aria-pressed={s.original} disabled={!ready} onClick={() => up({ original: true })}>Original</button><button aria-pressed={!s.original} disabled={!ready} onClick={() => up({ original: false })}>Machine</button></div>
    </nav>
    <input ref={file} type="file" accept="audio/*,.mp3,.m4a,.wav,.aac,.ogg" hidden onChange={(e) => { open(e.target.files?.[0]); e.target.value = ''; }} />
  </div>);
}
(window as any).__rain = engine;
createRoot(document.getElementById('root')!).render(<App />);
