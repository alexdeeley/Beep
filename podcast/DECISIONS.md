# Decisions, deviations and what is not tested

## Where I chose differently from the brief

**Uploads go through the Worker in 8 MB parts, not straight to R2 with presigned URLs.** Direct-to-R2 uploads need an R2 API token (an S3 access key and secret) stored as a secret, and a browser-visible signing step. The Worker's own R2 binding can run the same multipart upload with no extra secret to leak. Each part is its own small request, so the Worker's request size limit never matters, a part that fails is retried alone, and an interrupted upload resumes (the page asks which parts the server holds and sends only the rest). Files up to 500 MB are accepted (about nine hours at 128 kbps).

**Audio is served by the Worker at `podcast.deeley.org/audio/<id>.mp3`, not from a separate R2 domain.** One address, HTTPS from the same certificate, byte ranges (200, 206, 416, HEAD, ETag/304) and download counting in one place. The trade-off is that every audio request is a Worker request, which counts against the plan (see DEPLOY.md, "Costs"). The audio address is fixed when the episode is created and does not depend on whether it is published, so unpublishing never breaks an existing link.

**The public site is server-rendered HTML with a small vanilla player, not React.** It loads fast, works in any podcast crawler and search engine, and the player is about 150 lines. The admin is a React + TypeScript app, which is where interactivity matters.

**Artwork is resized in the browser.** Workers have no image library and Cloudflare Images is a paid add-on. The admin page checks the image is square and at least 1400 px, makes the feed copy (up to 3000 px), 600 px and 300 px JPEGs with a canvas, and uploads those with the original untouched. The Worker re-checks every file's type and dimensions from its bytes.

**Transcripts and chapters are not built yet.** The database has a reserved `transcript_key` column and the feed and pages are structured so they can be added, as the brief asked. Version one concentrates on upload, publish and distribute.

## How the important rules are enforced

- **Admin is locked unless Access is configured.** The Worker verifies the Cloudflare Access JWT (RS256 signature against your team's keys, issuer, audience, expiry, email) on `/admin`, on `/admin/preview/*` and on every `/api/admin/*` call. If `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD` is empty, all of it refuses (503) rather than opening up. An optional email allow-list (`ADMIN_EMAILS`) sits on top. Writes also require a same-origin `Origin` header.
- **Publishing is idempotent and reports each step.** Audio present and the right size, details complete, the feed would still validate with this episode in it, state saved, feed rebuilt and the episode found in it. A failure stops there, says which step and why, and pressing Publish again is safe. Creating an episode from an upload twice returns the same episode.
- **Feed rules.** Only live episodes appear. Newest first. `guid` is assigned once. `pubDate` is the first time the episode went live and survives unpublish and republish. Enclosure length is the real byte size. A scheduled episode is treated as live from its time even before the 5-minute cron tick flips its status, so a late tick never delays it.
- **Slug and audio address are permanent** once an episode has been published (editing the page address is refused with a message).
- **Deleting needs typing the page address, and the episode must be unpublished first.** The MP3 stays in storage unless you also tick the delete-the-audio choice.
- **Analytics are daily counters** of audio requests, audio starts (requests beginning at byte 0), feed requests and page views. No IP addresses or listener identifiers are stored, and the page says plainly that requests are not listeners.

## Tested here

- 47 unit tests and 37 end-to-end tests (the real Worker in workerd with real D1 and R2 storage, signed Access tokens, an iPhone 15 browser profile). They cover uploads in parts, out of order and resumed; rejection of non-MP3 and wrong-sized parts; every admin route refusing missing, forged, wrong-audience and cross-site requests; draft, preview, publish, edit, unpublish, republish, archive, delete; scheduling and the cron job; the feed (well-formedness, required tags, enclosure size matches the stored file, ETag/304); byte ranges; search and paging; artwork validation; backups; the admin and the public player in a phone-sized browser, with no sideways scrolling, controls at least 44 px (player controls 56 px), and no console errors.
- The feed validator script run against the live local feed.
- Placeholder artwork checked by eye.

## Not tested here, and why

- **A real Cloudflare Access sign-in on the deployed site.** It needs your Cloudflare account. The token check is tested with real signed tokens, but the Access application itself (DEPLOY.md, step 5) is yours to create.
- **The deployed domain, DNS and certificate.** The deploy workflow's smoke test checks the feed, the home page, and that `/admin` and `/api/admin` are not open to the public.
- **Apple Podcasts and Spotify accepting the feed.** Only they can say. The validator checks everything they document; submission is a manual one-time step.
- **Hearing audio on a real iPhone.** The test files are silent MPEG frames, which headless browsers do not always decode, so the player tests check its wiring (source, speed, controls) and not sound. Try the first real episode in Safari, from the Home Screen, and in a podcast app.
- **Large real-world uploads on a poor connection.** Resume and retry are tested, but not a 300 MB upload over mobile data.
