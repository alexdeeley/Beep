import { useEffect, useState } from 'react';
import { api } from './api';
import { Distribution, SettingsPage } from './Settings';
import { EpisodeEditor, UploadPage } from './Upload';
import { Copy, Msg, bytes, dur, nav, useApi, when } from './ui';

const TABS: [string, string][] = [['/', 'Overview'], ['/upload', 'Upload'], ['/episodes', 'Episodes'], ['/settings', 'Show'], ['/distribution', 'Distribution'], ['/system', 'System']];

function useRoute() {
  const get = () => location.hash.replace(/^#/, '') || '/';
  const [r, setR] = useState(get());
  useEffect(() => { const f = () => { setR(get()); window.scrollTo(0, 0); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  return r;
}

export function App() {
  const route = useRoute();
  const me = useApi<{ email: string }>('me');
  const seg = route.split('?')[0]!.split('/').filter(Boolean);
  const active = '/' + (seg[0] ?? '');
  let page;
  if (!seg.length) page = <Overview />;
  else if (seg[0] === 'upload') page = <UploadPage />;
  else if (seg[0] === 'episodes' && seg[1]) page = <EpisodeEditor key={seg[1]} id={seg[1]} />;
  else if (seg[0] === 'episodes') page = <Episodes key={route} />;
  else if (seg[0] === 'settings') page = <SettingsPage />;
  else if (seg[0] === 'distribution') page = <Distribution />;
  else if (seg[0] === 'system') page = <System />;
  else page = <Msg kind="error">Page not found.</Msg>;
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header className="top"><div className="wrap">
        <a className="mark" href="#/">How <span>To</span> Be · Admin</a>
        <nav aria-label="Admin">{TABS.map(([to, label]) => <a key={to} href={`#${to}`} className={to === '/upload' ? 'up' : ''} aria-current={active === to ? 'page' : undefined}>{label}</a>)}</nav>
      </div></header>
      <main id="main" className="wrap" tabIndex={-1}>{page}
        <p className="hint foot">{me.data ? `Signed in as ${me.data.email}. ` : ''}<a href="/" target="_blank" rel="noopener">View public site</a></p></main>
    </>
  );
}

function Overview() {
  const { data, error, reload } = useApi<any>('overview');
  if (error) return <Msg kind="error">{error}</Msg>;
  if (!data) return <p>Loading…</p>;
  const l = data.latest_published;
  return (
    <>
      <h1>Overview</h1>
      <div className="stats">
        <Stat n={data.published} label="Published" to="/episodes?status=published" />
        <Stat n={data.drafts} label="Drafts" to="/episodes?status=draft" />
        <Stat n={data.scheduled} label="Scheduled" to="/episodes?status=scheduled" />
      </div>
      <a className="btn primary big" href="#/upload">＋ Upload a new episode</a>
      <section className="card"><h2>Latest published</h2>
        {l ? <p><a href={`#/episodes/${l.id}`}><b>{l.title}</b></a><br /><span className="hint">{when(l.published_at ?? l.publish_at)} · {dur(l.audio_duration)} · <a href={l.page_url} target="_blank" rel="noopener">public page</a></span></p> : <p>Nothing published yet.</p>}
        <h2>Latest upload</h2>
        <p>{data.latest_upload ? <>{data.latest_upload.filename} · {bytes(data.latest_upload.size)} · {when(data.latest_upload.completed_at)}</> : 'No uploads yet.'}</p></section>
      <section className="card"><h2>RSS feed</h2>
        <p><span className={`pill ${data.feed.ok ? 'good' : 'bad'}`}>{data.feed.ok ? 'Valid' : 'Needs attention'}</span> {data.feed.episodes} episode(s) in the feed</p>
        <p className="mono">{data.feed.url}</p>
        <div className="row"><Copy text={data.feed.url} label="Copy feed URL" /><a className="btn" href="#/distribution">Check &amp; submit</a><button className="btn" onClick={reload}>Refresh</button></div>
        {data.feed.errors.map((e: string) => <Msg key={e} kind="error">{e}</Msg>)}
        {data.feed.warnings.map((e: string) => <Msg key={e} kind="info">{e}</Msg>)}</section>
      <section className="card"><h2>Storage &amp; distribution</h2>
        <p>Audio stored: <b>{bytes(data.audio_bytes)}</b></p>
        <p>Apple Podcasts: <Link url={data.distribution.apple_url} /> · Spotify: <Link url={data.distribution.spotify_url} /></p></section>
    </>
  );
}
const Link = ({ url }: { url: string }) => (url ? <a href={url} target="_blank" rel="noopener">linked</a> : <span className="hint">not set yet</span>);
const Stat = ({ n, label, to }: { n: number; label: string; to: string }) => <a className="stat" href={`#${to}`}><b>{n}</b><span>{label}</span></a>;

function Episodes() {
  const [status, setStatus] = useState(new URLSearchParams(location.hash.split('?')[1] ?? '').get('status') ?? 'all');
  const { data, error } = useApi<{ episodes: any[] }>(`episodes?status=${status}`);
  return (
    <>
      <h1>Episodes</h1>
      <div className="tabs" role="tablist" aria-label="Filter episodes">{['all', 'draft', 'scheduled', 'published', 'archived'].map((s) => <button key={s} role="tab" aria-selected={status === s} className="btn" onClick={() => setStatus(s)}>{s}</button>)}</div>
      <Msg kind="error">{error}</Msg>
      {!data ? <p>Loading…</p> : !data.episodes.length ? <div className="card"><p>No {status === 'all' ? '' : status} episodes.</p><a className="btn primary" href="#/upload">Upload an episode</a></div> : (
        <ul className="eplist">{data.episodes.map((e) => (
          <li key={e.id}><a href={`#/episodes/${e.id}`}><b>{e.title}</b><span className="hint">{e.episode_number !== null ? `Ep ${e.episode_number} · ` : ''}{dur(e.audio_duration)} · {e.status === 'scheduled' ? `goes live ${when(e.publish_at)}` : when(e.published_at ?? e.created_at)}</span></a><span className={`pill ${e.status}`}>{e.status}</span></li>
        ))}</ul>)}
    </>
  );
}

function System() {
  const sys = useApi<any>('system'), an = useApi<any>('analytics');
  const [msg, setMsg] = useState('');
  const s = sys.data, a = an.data;
  return (
    <>
      <h1>Storage &amp; system</h1>
      <Msg kind="error">{sys.error || an.error}</Msg>
      {s && <section className="card"><h2>Status</h2>
        <ul className="checks">
          <li className={s.access_configured ? 'ok' : 'no'}>Cloudflare Access {s.access_configured ? 'is verifying every admin request' : 'is not configured. Admin is locked.'}</li>
          <li className={s.database ? 'ok' : 'no'}>Database {s.database ? 'is ready' : 'has not been migrated'}</li>
          <li className={s.storage ? 'ok' : 'no'}>Audio storage {s.storage ? `is reachable · ${bytes(s.storage_bytes)} in ${s.storage_objects} files` : `is unreachable ${s.storage_note}`}</li>
          <li className="ok">Scheduled publishing last ran: {s.last_publish_check ? when(Date.parse(s.last_publish_check)) : 'not yet'}</li>
          <li className={s.last_backup ? 'ok' : 'no'}>Last automatic backup: {s.last_backup ? when(Date.parse(s.last_backup)) : 'not yet (runs daily at 03:00 UTC)'}</li>
          {s.unfinished_uploads > 0 && <li className="no">{s.unfinished_uploads} unfinished upload(s). They are cleared automatically after three days.</li>}
        </ul></section>}
      <section className="card"><h2>Backups</h2>
        <p className="hint">A backup is a file containing every episode, setting and counter. Audio and artwork stay in storage, which is not deleted by unpublishing.</p>
        <div className="row"><a className="btn" href="/api/admin/backup/export" download>Download backup now</a>
          <button className="btn" onClick={() => api('backup/run', { method: 'POST' }).then((r: any) => { setMsg(`Saved ${r.key}`); sys.reload(); }, (e) => setMsg(e.message))}>Save a copy in storage</button></div>
        <Msg kind="info">{msg}</Msg>
        {s?.backups?.length > 0 && <ul className="plain">{s.backups.map((b: any) => <li key={b.key}>{b.key.split('/').pop()} · {bytes(b.size)}</li>)}</ul>}</section>
      {a && <section className="card"><h2>Plays (last 30 days)</h2>
        <p className="hint">{a.note}</p>
        <p>Feed requests: <b>{a.feed_requests}</b></p>
        {!a.top.length ? <p>No audio requests yet.</p> : <table><thead><tr><th scope="col">Episode</th><th scope="col">Starts</th><th scope="col">Requests</th></tr></thead><tbody>{a.top.map((t: any) => <tr key={t.id}><td>{t.title ?? t.id}</td><td>{t.starts}</td><td>{t.requests}</td></tr>)}</tbody></table>}</section>}
    </>
  );
}
