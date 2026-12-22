import { categoryProblem } from '../shared/categories';
import { isHttpUrl } from '../shared/util';
import { DEFAULT_SETTINGS, type Settings } from '../shared/types';

const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
const UUID = /^[0-9a-f-]{36}$/;

export function parseSettings(input: unknown, current: Settings): { value?: Settings; errors?: string[] } {
  const b = (input && typeof input === 'object' ? input : {}) as Record<string, any>;
  const errors: string[] = [];
  const s: Settings = { ...current, social: { ...current.social } };
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => { s[k] = v; };
  if ('title' in b) { const v = str(b.title, 120); if (!v) errors.push('The show needs a title.'); else set('title', v); }
  if ('author' in b) { const v = str(b.author, 120); if (!v) errors.push('The show needs an author name.'); else set('author', v); }
  if ('description' in b) { const v = str(b.description, 4000); if (!v) errors.push('The show needs a description.'); else set('description', v); }
  if ('language' in b) { const v = str(b.language, 12); if (!/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(v)) errors.push('Language should be a code like en or en-GB.'); else set('language', v); }
  if ('copyright' in b) set('copyright', str(b.copyright, 200));
  if ('email' in b) { const v = str(b.email, 200); if (v && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) errors.push('That email address does not look right.'); else set('email', v); }
  if ('explicit' in b) { if (b.explicit !== 'yes' && b.explicit !== 'no') errors.push('Explicit must be yes or no.'); else set('explicit', b.explicit); }
  for (const k of ['category', 'subcategory', 'category2', 'subcategory2'] as const) if (k in b) set(k, str(b[k], 80));
  const p1 = categoryProblem(s.category, s.subcategory); if (p1) errors.push(p1);
  if (s.category2 || s.subcategory2) { const p2 = categoryProblem(s.category2, s.subcategory2); if (p2) errors.push(p2); }
  for (const k of ['artwork_id', 'default_episode_artwork_id'] as const) if (k in b) { const v = str(b[k], 40); if (v && !UUID.test(v)) errors.push('Bad artwork id.'); else set(k, v); }
  if ('apple_url' in b) { const v = str(b.apple_url, 500); if (v && (!isHttpUrl(v) || !/(^|\.)apple\.com$/.test(new URL(v).hostname))) errors.push('The Apple Podcasts link should be a podcasts.apple.com address.'); else set('apple_url', v); }
  if ('spotify_url' in b) { const v = str(b.spotify_url, 500); if (v && (!isHttpUrl(v) || !/(^|\.)spotify\.com$/.test(new URL(v).hostname))) errors.push('The Spotify link should be an open.spotify.com address.'); else set('spotify_url', v); }
  if ('distribution_status' in b) { if (!['not_submitted', 'submitted', 'approved'].includes(b.distribution_status)) errors.push('Bad distribution status.'); else set('distribution_status', b.distribution_status); }
  if (b.social && typeof b.social === 'object') for (const k of Object.keys(DEFAULT_SETTINGS.social) as (keyof Settings['social'])[]) if (k in b.social) { const v = str(b.social[k], 300); if (v && !isHttpUrl(v)) errors.push(`The ${k} link must be a web address starting with https://.`); else s.social[k] = v; }
  return errors.length ? { errors } : { value: s };
}
