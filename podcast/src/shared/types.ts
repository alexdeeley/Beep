export type EpisodeStatus = 'draft' | 'scheduled' | 'published' | 'archived';
export type Explicit = 'default' | 'yes' | 'no';

export interface Episode {
  id: string;
  guid: string;
  slug: string;
  title: string;
  subtitle: string;
  description: string;
  show_notes: string;
  episode_number: number | null;
  season_number: number | null;
  episode_type: 'full' | 'trailer' | 'bonus';
  status: EpisodeStatus;
  publish_at: number | null;
  published_at: number | null;
  explicit: Explicit;
  website_url: string;
  audio_key: string;
  audio_size: number;
  audio_type: string;
  audio_duration: number;
  upload_id: string | null;
  artwork_id: string | null;
  transcript_key: string | null;
  created_at: number;
  updated_at: number;
}

export interface Settings {
  title: string;
  site_url: string;
  author: string;
  description: string;
  language: string;
  category: string;
  subcategory: string;
  category2: string;
  subcategory2: string;
  copyright: string;
  email: string;
  explicit: 'yes' | 'no';
  artwork_id: string;          // main show artwork ('' = built-in placeholder)
  default_episode_artwork_id: string;
  apple_url: string;
  spotify_url: string;
  distribution_status: 'not_submitted' | 'submitted' | 'approved';
  social: { instagram: string; substack: string; bluesky: string; website: string };
}

export const DEFAULT_SETTINGS: Settings = {
  title: 'How To Be with Alex Deeley',
  site_url: 'https://podcast.deeley.org',
  author: 'Alex Deeley',
  description: 'A podcast about how to be: how to look, listen, make things and live well, with Alex Deeley.',
  language: 'en',
  category: 'Society & Culture',
  subcategory: '',
  category2: 'Arts',
  subcategory2: '',
  copyright: '© Alex Deeley',
  email: '',
  explicit: 'no',
  artwork_id: '',
  default_episode_artwork_id: '',
  apple_url: '',
  spotify_url: '',
  distribution_status: 'not_submitted',
  social: { instagram: '', substack: '', bluesky: '', website: 'https://deeley.org' },
};

export interface StepResult { name: string; ok: boolean; detail?: string }
