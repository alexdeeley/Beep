-- How To Be with Alex Deeley: database schema.
-- Times are Unix milliseconds. Audio itself lives in R2, never here.

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,            -- JSON
  updated_at INTEGER NOT NULL
);

CREATE TABLE episodes (
  id TEXT PRIMARY KEY,            -- uuid
  guid TEXT NOT NULL UNIQUE,      -- RSS <guid>; assigned once, never changed
  slug TEXT NOT NULL UNIQUE,      -- public page address; fixed once published
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',   -- plain text summary
  show_notes TEXT NOT NULL DEFAULT '',    -- plain text; links and paragraphs are rendered safely
  episode_number INTEGER,
  season_number INTEGER,
  episode_type TEXT NOT NULL DEFAULT 'full',  -- full | trailer | bonus
  status TEXT NOT NULL DEFAULT 'draft',       -- draft | scheduled | published | archived
  publish_at INTEGER,             -- when a scheduled episode goes live
  published_at INTEGER,           -- first time it went live; kept for the RSS pubDate even after unpublish/republish
  explicit TEXT NOT NULL DEFAULT 'default',   -- default | yes | no
  website_url TEXT NOT NULL DEFAULT '',
  audio_key TEXT NOT NULL,        -- R2 key, fixed at upload; the public URL derives from it
  audio_size INTEGER NOT NULL,
  audio_type TEXT NOT NULL DEFAULT 'audio/mpeg',
  audio_duration INTEGER NOT NULL DEFAULT 0,  -- seconds
  upload_id TEXT UNIQUE,          -- makes "create episode from this upload" idempotent
  artwork_id TEXT,                -- artwork folder in R2 (podcast/artwork/<id>/...)
  transcript_key TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX episodes_status_pub ON episodes(status, published_at DESC);
CREATE INDEX episodes_publish_at ON episodes(status, publish_at);

CREATE TABLE uploads (
  id TEXT PRIMARY KEY,            -- uuid; also the audio object name
  r2_upload_id TEXT NOT NULL,     -- R2 multipart upload id
  key TEXT NOT NULL,              -- final R2 key
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,          -- declared size
  part_size INTEGER NOT NULL,
  total_parts INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'uploading',  -- uploading | complete | aborted
  duration INTEGER,               -- seconds, measured on the server after completion
  created_at INTEGER NOT NULL,
  completed_at INTEGER
);

CREATE TABLE upload_parts (
  upload_id TEXT NOT NULL,
  n INTEGER NOT NULL,             -- 1-based part number
  etag TEXT NOT NULL,
  size INTEGER NOT NULL,
  PRIMARY KEY (upload_id, n)
);

-- Daily counters only: no IP addresses, no listener identifiers.
CREATE TABLE stats (
  day TEXT NOT NULL,              -- YYYY-MM-DD (UTC)
  episode_id TEXT NOT NULL,       -- '' for feed/site-wide
  kind TEXT NOT NULL,             -- audio_request | audio_start | feed | page
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, episode_id, kind)
);
