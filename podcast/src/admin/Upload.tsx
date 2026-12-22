import { useEffect, useRef, useState } from 'react';
import { ApiError, api, uploadArtwork, uploadMp3, type UploadProgress, type UploadResult } from './api';
import { Field, Msg, bytes, dur, fromLocalInput, nav, toLocalInput, useApi, when } from './ui';

type Step = { name: string; ok: boolean; detail?: string };

export function UploadPage() {
  const [file, setFile] = useState<File | null>(null);
  const [prog, setProg] = useState<UploadProgress | null>(null);
  const [res, setRes] = useState<UploadResult | null>(null);
  const [err, setErr] = useState('');
  const [drag, setDrag] = useState(false);
  const ctl = useRef<AbortController | null>(null);

  const start = async (f: File) => {
    setErr(''); setRes(null); setFile(f); setProg(null);
    if (!/\.mp3$/i.test(f.name) && f.type !== 'audio/mpeg') { setErr('That is not an MP3. Export your episode as an MP3 and try again.'); setFile(null); return; }
    ctl.current = new AbortController();
    try { setRes(await uploadMp3(f, setProg, ctl.current.signal)); }
    catch (e) { if ((e as Error).name !== 'AbortError') setErr(`${(e as Error).message} Your progress is saved. Press Retry to continue from where it stopped.`); }
  };
  const uploading = file && !res && !err;
  return (
    <>
      <h1>Upload episode</h1>
      {!res && (
        <section className="card">
          <label className={`drop${drag ? ' over' : ''}`} onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) start(f); }}>
            <span className="big">{file ? file.name : 'Choose an MP3'}</span>
            <span className="hint">{file ? bytes(file.size) : 'Tap to pick from Files, or drag it here'}</span>
            <input type="file" accept=".mp3,audio/mpeg" onChange={(e) => { const f = e.target.files?.[0]; if (f) start(f); }} disabled={!!uploading} />
          </label>
          {prog && (
            <div aria-live="polite">
              <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((prog.loaded / prog.total) * 100)} aria-label="Upload progress"><i style={{ width: `${(prog.loaded / prog.total) * 100}%` }} /></div>
              <p><b>{Math.round((prog.loaded / prog.total) * 100)}%</b> · {bytes(prog.loaded)} of {bytes(prog.total)}{prog.speed > 0 ? ` · ${bytes(prog.speed)}/s` : ''} · part {prog.part} of {prog.parts}{prog.retry ? ` · retrying (${prog.retry})` : ''}</p>
              {uploading && <button className="btn" onClick={() => { ctl.current?.abort(); setErr('Upload paused. Press Retry to continue.'); }}>Pause</button>}
            </div>)}
          <Msg kind="error">{err}</Msg>
          {err && file && <button className="btn primary" onClick={() => start(file)}>Retry upload</button>}
        </section>)}
      {res && <><Msg kind="ok">Uploaded {res.filename} · {bytes(res.size)} · {dur(res.duration)}. Now describe it.</Msg><EpisodeForm uploadId={res.id} duration={res.duration} fileName={res.filename} /></>}
    </>
  );
}

export function EpisodeEditor({ id }: { id: string }) {
  const { data, error } = useApi<{ episode: any }>(`episodes/${id}`);
  if (error) return <Msg kind="error">{error}</Msg>;
  if (!data) return <p>Loading…</p>;
  return <><h1>Edit episode</h1><EpisodeForm episode={data.episode} duration={data.episode.audio_duration} /></>;
}

function EpisodeForm({ uploadId, episode, duration, fileName }: { uploadId?: string; episode?: any; duration: number; fileName?: string }) {
  const [ep, setEp] = useState<any>(episode ?? null);
  const [f, setF] = useState({
    title: episode?.title ?? (fileName ?? '').replace(/\.mp3$/i, '').replace(/[_-]+/g, ' '), subtitle: episode?.subtitle ?? '', description: episode?.description ?? '', show_notes: episode?.show_notes ?? '',
    episode_number: episode?.episode_number ?? '', season_number: episode?.season_number ?? '', explicit: episode?.explicit ?? 'default', website_url: episode?.website_url ?? '',
    publish_at: toLocalInput(episode?.publish_at ?? episode?.published_at ?? null), episode_type: episode?.episode_type ?? 'full',
  });
  const [art, setArt] = useState<string | null>(episode?.artwork_id ?? null);
  const [artUrl, setArtUrl] = useState<string | null>(episode?.artwork_url ?? null);
  const [busy, setBusy] = useState(''), [err, setErr] = useState(''), [ok, setOk] = useState('');
  const [steps, setSteps] = useState<Step[]>([]);
  const set = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }));
  const payload = () => ({ ...f, episode_number: f.episode_number === '' ? null : Number(f.episode_number), season_number: f.season_number === '' ? null : Number(f.season_number), publish_at: fromLocalInput(f.publish_at), artwork_id: art });

  const save = async (): Promise<any> => {
    if (ep) { const r = await api(`episodes/${ep.id}`, { method: 'PATCH', json: payload() }); setEp(r.episode); return r.episode; }
    const r = await api('episodes', { method: 'POST', json: { ...payload(), upload_id: uploadId } });
    setEp(r.episode); history.replaceState(null, '', `#/episodes/${r.episode.id}`); return r.episode;
  };
  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label); setErr(''); setOk(''); setSteps([]);
    try { await fn(); } catch (e) { setErr((e as Error).message); if (e instanceof ApiError && e.body?.steps) setSteps(e.body.steps); } finally { setBusy(''); }
  };
  const doPublish = (mode: 'now' | 'schedule') => run(mode === 'now' ? 'Publishing…' : 'Scheduling…', async () => {
    let at: number | null = null;
    if (mode === 'schedule') { at = fromLocalInput(f.publish_at); if (!at || at <= Date.now()) throw new Error('Pick a date and time in the future to schedule.'); }
    const e = await save();
    const r = await api(`episodes/${e.id}/${mode === 'now' ? 'publish' : 'schedule'}`, { method: 'POST', json: mode === 'now' ? { when: f.publish_at && fromLocalInput(f.publish_at)! <= Date.now() ? fromLocalInput(f.publish_at) : Date.now() } : { when: at } });
    setEp(r.episode); setSteps(r.steps); setOk(mode === 'now' ? 'Published. It is in your feed now.' : `Scheduled for ${when(at)}.`);
  });
  const doSave = () => run('Saving…', async () => { await save(); setOk('Saved.'); });
  const action = (path: string, okMsg: string) => run('Working…', async () => { const r = await api(`episodes/${ep.id}/${path}`, { method: 'POST' }); setEp(r.episode); setOk(okMsg); });
  const del = () => run('Deleting…', async () => {
    const c = window.prompt(`This removes the episode from your list for good.\nType its page address to confirm:\n${ep.slug}`);
    if (c === null) return;
    const withAudio = window.confirm('Also delete the MP3 from storage? Press Cancel to keep the audio file.');
    await api(`episodes/${ep.id}?confirm=${encodeURIComponent(c.trim())}${withAudio ? '&audio=1' : ''}`, { method: 'DELETE' }); nav('/episodes');
  });
  const pickArt = (file?: File) => file && run('Preparing artwork…', async () => { const r = await uploadArtwork(file); setArt(r.artwork_id); setArtUrl(r.url); setOk('Artwork ready. Save to keep it.'); });
  const status = ep?.status ?? 'draft';
  const live = status === 'published';
  useEffect(() => { document.title = f.title ? `${f.title} · Podcast admin` : 'Podcast admin'; }, [f.title]);

  return (
    <form className="card form" onSubmit={(e) => { e.preventDefault(); doSave(); }}>
      <p><span className={`pill ${status}`}>{status}</span> · {dur(duration)}{ep && <> · <a href={ep.page_url} target="_blank" rel="noopener">public page</a></>}{ep && <> · <a href={ep.audio_url} target="_blank" rel="noopener">audio link</a></>}</p>
      <Field id="title" label="Episode title"><input id="title" required maxLength={200} value={f.title} onChange={(e) => set('title', e.target.value)} /></Field>
      <Field id="subtitle" label="Subtitle (optional)"><input id="subtitle" maxLength={255} value={f.subtitle} onChange={(e) => set('subtitle', e.target.value)} /></Field>
      <Field id="description" label="Description" hint="A few sentences. This is what Apple Podcasts and Spotify show in listings."><textarea id="description" rows={4} maxLength={4000} value={f.description} onChange={(e) => set('description', e.target.value)} /></Field>
      <Field id="notes" label="Show notes" hint="Links become clickable. Blank lines start a new paragraph."><textarea id="notes" rows={8} value={f.show_notes} onChange={(e) => set('show_notes', e.target.value)} /></Field>
      <div className="two">
        <Field id="epn" label="Episode number"><input id="epn" inputMode="numeric" pattern="[0-9]*" value={f.episode_number} onChange={(e) => set('episode_number', e.target.value)} /></Field>
        <Field id="sn" label="Season number"><input id="sn" inputMode="numeric" pattern="[0-9]*" value={f.season_number} onChange={(e) => set('season_number', e.target.value)} /></Field>
      </div>
      <div className="two">
        <Field id="type" label="Episode type"><select id="type" value={f.episode_type} onChange={(e) => set('episode_type', e.target.value)}><option value="full">Full episode</option><option value="trailer">Trailer</option><option value="bonus">Bonus</option></select></Field>
        <Field id="expl" label="Explicit content"><select id="expl" value={f.explicit} onChange={(e) => set('explicit', e.target.value)}><option value="default">Same as the show</option><option value="no">Clean</option><option value="yes">Explicit</option></select></Field>
      </div>
      <Field id="pub" label="Publication date and time" hint="Leave blank to publish now. Pick a future time and press Schedule to publish automatically."><input id="pub" type="datetime-local" value={f.publish_at} onChange={(e) => set('publish_at', e.target.value)} /></Field>
      <Field id="url" label="Episode website address (optional)"><input id="url" type="url" inputMode="url" placeholder="https://" value={f.website_url} onChange={(e) => set('website_url', e.target.value)} /></Field>
      <div className="field"><span className="lbl">Episode artwork (optional)</span>
        <div className="artrow">{artUrl && <img src={artUrl} alt="Episode artwork preview" width="96" height="96" />}
          <label className="btn">{artUrl ? 'Replace image' : 'Choose image'}<input type="file" accept="image/jpeg,image/png" hidden onChange={(e) => pickArt(e.target.files?.[0])} /></label>
          {art && <button type="button" className="btn" onClick={() => { setArt(null); setArtUrl(null); }}>Use show artwork</button>}</div>
        <p className="hint">Square JPEG or PNG, at least 1400 × 1400 (3000 × 3000 is best). The original is kept as is.</p></div>

      <Msg kind="error">{err}</Msg><Msg kind="ok">{ok}</Msg>
      {steps.length > 0 && <ol className="steps" aria-label="Publishing steps">{steps.map((s, i) => <li key={i} className={s.ok ? 'ok' : 'no'}>{s.name}{s.detail ? `: ${s.detail}` : ''}</li>)}</ol>}
      <div className="actions">
        <button type="submit" className="btn" disabled={!!busy}>{busy || 'Save draft'}</button>
        {ep && <a className="btn" href={`/admin/preview/${ep.id}`} target="_blank" rel="noopener">Preview</a>}
        {!live && <button type="button" className="btn primary" disabled={!!busy} onClick={() => doPublish('now')}>Publish now</button>}
        {!live && <button type="button" className="btn" disabled={!!busy} onClick={() => doPublish('schedule')}>Schedule</button>}
        {live && <button type="button" className="btn" disabled={!!busy} onClick={() => doPublish('now')}>Save &amp; re-publish</button>}
        {(live || status === 'scheduled') && <button type="button" className="btn" disabled={!!busy} onClick={() => { if (window.confirm('Remove this episode from the website and RSS feed? The audio stays in storage.')) action('unpublish', 'Unpublished. It is now a draft.'); }}>Unpublish</button>}
        {ep && status !== 'archived' && !live && <button type="button" className="btn" disabled={!!busy} onClick={() => action('archive', 'Archived.')}>Archive</button>}
        {ep && !live && status !== 'scheduled' && <button type="button" className="btn danger" disabled={!!busy} onClick={del}>Delete</button>}
      </div>
    </form>
  );
}
