import { useEffect, useState } from 'react';
import { APPLE_CATEGORIES } from '../shared/categories';
import { api, uploadArtwork } from './api';
import { Copy, Field, Msg, useApi } from './ui';

export function SettingsPage() {
  const { data, error } = useApi<any>('settings');
  const [s, setS] = useState<any>(null);
  const [art, setArt] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [ok, setOk] = useState('');
  useEffect(() => { if (data) { setS(data); setArt(data.artwork_id ? `/artwork/${data.artwork_id}/600.jpg` : '/artwork/placeholder-600.png'); } }, [data]);
  if (error) return <Msg kind="error">{error}</Msg>;
  if (!s) return <p>Loading…</p>;
  const set = (k: string, v: any) => setS((p: any) => ({ ...p, [k]: v }));
  const subs = (c: string) => APPLE_CATEGORIES[c] ?? [];
  const save = async (patch: any = s) => { setBusy(true); setErr(''); setOk(''); try { const r = await api('settings', { method: 'PUT', json: patch }); setS(r); setOk('Saved. The RSS feed and website now use these settings.'); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const pick = async (file?: File, key: 'artwork_id' | 'default_episode_artwork_id' = 'artwork_id') => {
    if (!file) return; setBusy(true); setErr('');
    try { const r = await uploadArtwork(file); set(key, r.artwork_id); if (key === 'artwork_id') setArt(r.url); await save({ ...s, [key]: r.artwork_id }); } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <>
      <h1>Show settings</h1>
      <form className="card form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="field"><span className="lbl">Show artwork</span>
          <div className="artrow"><img src={art} alt="Current show artwork" width="120" height="120" />
            <label className="btn">Upload artwork<input type="file" accept="image/jpeg,image/png" hidden onChange={(e) => pick(e.target.files?.[0])} /></label></div>
          <p className="hint">Square JPEG or PNG, 3000 × 3000 recommended (1400 minimum). Until you upload one, a typographic placeholder is used.</p></div>
        <Field id="title" label="Podcast name"><input id="title" value={s.title} onChange={(e) => set('title', e.target.value)} /></Field>
        <Field id="author" label="Author"><input id="author" value={s.author} onChange={(e) => set('author', e.target.value)} /></Field>
        <Field id="desc" label="Description"><textarea id="desc" rows={5} value={s.description} onChange={(e) => set('description', e.target.value)} /></Field>
        <div className="two">
          <Field id="lang" label="Language" hint="For example en or en-GB"><input id="lang" value={s.language} onChange={(e) => set('language', e.target.value)} /></Field>
          <Field id="expl" label="Explicit content"><select id="expl" value={s.explicit} onChange={(e) => set('explicit', e.target.value)}><option value="no">No</option><option value="yes">Yes</option></select></Field>
        </div>
        <div className="two">
          <Field id="c1" label="Primary category"><select id="c1" value={s.category} onChange={(e) => { set('category', e.target.value); set('subcategory', ''); }}>{Object.keys(APPLE_CATEGORIES).map((c) => <option key={c}>{c}</option>)}</select></Field>
          <Field id="sc1" label="Subcategory"><select id="sc1" value={s.subcategory} onChange={(e) => set('subcategory', e.target.value)}><option value="">None</option>{subs(s.category).map((c) => <option key={c}>{c}</option>)}</select></Field>
        </div>
        <div className="two">
          <Field id="c2" label="Secondary category"><select id="c2" value={s.category2} onChange={(e) => { set('category2', e.target.value); set('subcategory2', ''); }}><option value="">None</option>{Object.keys(APPLE_CATEGORIES).map((c) => <option key={c}>{c}</option>)}</select></Field>
          <Field id="sc2" label="Subcategory"><select id="sc2" value={s.subcategory2} onChange={(e) => set('subcategory2', e.target.value)}><option value="">None</option>{subs(s.category2).map((c) => <option key={c}>{c}</option>)}</select></Field>
        </div>
        <Field id="copy" label="Copyright"><input id="copy" value={s.copyright} onChange={(e) => set('copyright', e.target.value)} /></Field>
        <Field id="mail" label="Contact email" hint="Apple Podcasts and Spotify email a code here to confirm you own the show. It also appears in the RSS feed."><input id="mail" type="email" inputMode="email" value={s.email} onChange={(e) => set('email', e.target.value)} /></Field>
        <h2>Social links</h2>
        {(['website', 'instagram', 'substack', 'bluesky'] as const).map((k) => <Field key={k} id={`soc-${k}`} label={k[0]!.toUpperCase() + k.slice(1)}><input id={`soc-${k}`} type="url" inputMode="url" placeholder="https://" value={s.social[k] ?? ''} onChange={(e) => set('social', { ...s.social, [k]: e.target.value })} /></Field>)}
        <div className="field"><span className="lbl">Default episode artwork</span><p className="hint">Used for episodes that have none of their own. {s.default_episode_artwork_id ? 'Set.' : 'Not set: the show artwork is used.'}</p>
          <label className="btn">Upload default<input type="file" accept="image/jpeg,image/png" hidden onChange={(e) => pick(e.target.files?.[0], 'default_episode_artwork_id')} /></label></div>
        <Msg kind="error">{err}</Msg><Msg kind="ok">{ok}</Msg>
        <div className="actions"><button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button></div>
      </form>
      <section className="card"><h2>How it will look</h2><p className="hint">A preview of the listing in podcast apps. The apps pull the real thing from your feed.</p>
        <div className="preview"><img src={art} alt="" width="96" height="96" /><div><b>{s.title}</b><br /><span>{s.author} · {s.category}{s.subcategory ? ` · ${s.subcategory}` : ''}</span><p>{s.description.slice(0, 220)}{s.description.length > 220 ? '…' : ''}</p></div></div></section>
    </>
  );
}

export function Distribution() {
  const { data, error } = useApi<any>('settings');
  const [s, setS] = useState<any>(null);
  const [check, setCheck] = useState<any>(null);
  const [err, setErr] = useState(''), [ok, setOk] = useState(''), [busy, setBusy] = useState('');
  useEffect(() => { if (data) setS(data); }, [data]);
  if (error) return <Msg kind="error">{error}</Msg>;
  if (!s) return <p>Loading…</p>;
  const feed = `${s.site_url}/feed.xml`;
  const set = (k: string, v: string) => setS((p: any) => ({ ...p, [k]: v }));
  const save = async () => { setBusy('save'); setErr(''); setOk(''); try { setS(await api('settings', { method: 'PUT', json: { apple_url: s.apple_url, spotify_url: s.spotify_url, email: s.email, distribution_status: s.distribution_status } })); setOk('Saved. Buttons for the links you filled in now appear on the public site.'); } catch (e) { setErr((e as Error).message); } finally { setBusy(''); } };
  const validate = async () => { setBusy('check'); setErr(''); try { setCheck(await api('feed/check')); } catch (e) { setErr((e as Error).message); } finally { setBusy(''); } };
  return (
    <>
      <h1>Distribution</h1>
      <section className="card"><h2>Your RSS feed</h2><p className="mono">{feed}</p>
        <div className="row"><Copy text={feed} label="Copy feed URL" /><a className="btn" href="/feed.xml" target="_blank" rel="noopener">Open feed</a><button className="btn primary" onClick={validate} disabled={!!busy}>{busy === 'check' ? 'Checking…' : 'Validate feed'}</button></div>
        {check && <div aria-live="polite"><Msg kind={check.ok ? 'ok' : 'error'}>{check.ok ? `Feed is valid · ${check.episodes} episode(s) · every audio file is in storage.` : 'The feed has problems that must be fixed before you submit it.'}</Msg>
          {check.errors.map((e: string) => <Msg key={e} kind="error">{e}</Msg>)}{check.warnings.map((e: string) => <Msg key={e} kind="info">{e}</Msg>)}</div>}</section>
      <section className="card"><h2>One-time setup</h2>
        <p>Apple and Spotify only need your feed address once. After that they check the feed themselves and pick up new episodes. Each service decides when to refresh, so a new episode can take anywhere from minutes to a few hours to appear. Being in the feed does not mean it is in the app yet.</p>
        <ol className="how">
          <li><b>Add a contact email and artwork</b> on the Show page, and publish at least one episode.</li>
          <li><b>Apple Podcasts:</b> sign in at podcastsconnect.apple.com, choose Add a show, paste the feed address, then submit. Review usually takes a few days.</li>
          <li><b>Spotify:</b> sign in at creators.spotify.com, choose Add your podcast, paste the feed address and confirm the code emailed to your contact address.</li>
          <li><b>Come back here</b> and paste each listing address once it is approved. The buttons on your public site switch on.</li>
        </ol></section>
      <form className="card form" onSubmit={(e) => { e.preventDefault(); save(); }}><h2>Listings</h2>
        <Field id="apple" label="Apple Podcasts listing address" hint="Looks like https://podcasts.apple.com/…"><input id="apple" type="url" inputMode="url" value={s.apple_url} onChange={(e) => set('apple_url', e.target.value)} /></Field>
        <Field id="spot" label="Spotify listing address" hint="Looks like https://open.spotify.com/show/…"><input id="spot" type="url" inputMode="url" value={s.spotify_url} onChange={(e) => set('spotify_url', e.target.value)} /></Field>
        <Field id="mail" label="Podcast contact email"><input id="mail" type="email" inputMode="email" value={s.email} onChange={(e) => set('email', e.target.value)} /></Field>
        <Field id="st" label="Setup status"><select id="st" value={s.distribution_status} onChange={(e) => set('distribution_status', e.target.value)}><option value="not_submitted">Not submitted yet</option><option value="submitted">Submitted, waiting for approval</option><option value="approved">Approved and live</option></select></Field>
        <Msg kind="error">{err}</Msg><Msg kind="ok">{ok}</Msg>
        <div className="actions"><button className="btn primary" disabled={!!busy}>{busy === 'save' ? 'Saving…' : 'Save'}</button></div></form>
    </>
  );
}
