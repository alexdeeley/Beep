# How To Be with Alex Deeley: podcast platform

My own podcast hosting, at **podcast.deeley.org**. Upload an MP3, fill in a title and description, press Publish. The website and the RSS feed update, and Apple Podcasts and Spotify pick the episode up from the feed.

- **Public site** (`/`): latest episode, archive with search and paging, one page per episode, a custom player, links to Apple Podcasts, Spotify and RSS (each shows only once its address is saved).
- **Private admin** (`/admin`): upload, drafts, scheduling, edit, unpublish, show settings, distribution, backups, plays. Protected by Cloudflare Access, and the Worker checks the Access token on every admin request itself.
- **Feed** (`/feed.xml`): RSS 2.0 with the iTunes and Podcasting 2.0 tags. Drafts, scheduled and unpublished episodes never appear in it. An episode's `guid` and audio address never change.

Runs entirely on Cloudflare: a Worker, R2 (audio and artwork), D1 (episodes and settings), Cron Triggers (scheduled publishing, daily backup) and Access (login).

## Set it up

Follow [DEPLOY.md](DEPLOY.md). The short version: run the **Deploy Cloudflare Workers** action with `podcast` chosen, create one Cloudflare Access application, put two values in GitHub, run the action again.

Design decisions and the things I could not test from here are in [DECISIONS.md](DECISIONS.md).

## Develop and test

```
npm ci
npm run typecheck
npm test              # 47 unit tests: MP3 parser, RSS, feed validator, Access token check, settings...
npm run test:e2e      # starts the real Worker locally (workerd with D1 and R2), then 37 end-to-end tests
```

The end-to-end tests sign their own Access tokens with a throw-away key, so the real authentication code runs; there is no bypass in the Worker. They cover uploading in parts and resuming, publishing, byte-range streaming, the feed, scheduling and the cron job, search and paging, backups, and an iPhone-sized browser driving the admin and the public player.

Check any feed (yours, once live) against what Apple and Spotify expect, including that every audio file is reachable and supports ranges:

```
npm run validate-feed -- https://podcast.deeley.org/feed.xml
```

`npm run placeholder-art` redraws the typographic launch artwork in `public/artwork/`.

## Layout

```
src/worker/   the Worker: routing, Access check, admin API, uploads, feed, pages, cron
src/shared/   code shared by the Worker, the admin app and the scripts (feed checker, helpers)
src/admin/    the admin app (React + TypeScript), built into public/admin/
public/       static files: site.css, player.js, placeholder artwork
migrations/   D1 schema
scripts/      provision (creates the database and bucket), validate-feed, placeholder art
tests/        unit and end-to-end tests
```
