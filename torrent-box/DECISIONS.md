# Decisions and findings

Where the build prompt was silent, or turned out to be wrong for the current versions of a library, the closest sound option was chosen and written down here. Items marked **Not testable here** could not be verified in the environment this was built in (no Docker daemon, no iPhone) and need a check on a real server and phone; the acceptance checklist at the end says so too.

## Framework and tooling

- **`proxy.ts` instead of `middleware.ts`.** The current Next.js (16) renamed middleware to *proxy* and runs it on the Node.js runtime. It does exactly the job the prompt gives `middleware.ts` (session required everywhere except `/login`, `/api/auth/login`, `/api/health` and `/dl/*`) and also issues the per-request CSP nonce. This also satisfies "no Edge runtime anywhere".
- **`"type": "module"`.** Needed so the TypeScript scripts (top-level `await`) run under `tsx`; Next's standalone server is ESM in that case and works unchanged. The worker and setup scripts are bundled with esbuild into single ESM files (`dist-worker/`), copied to `worker/` in the image, so the command is `node worker/cleanup.js` as specified.
- **Argon2 via `@node-rs/argon2`** (pre-built native binaries, no compiler needed in the image). Default algorithm is argon2id.
- **Sessions with `jose`** (`EncryptJWT`, `dir` + `A256GCM`): the cookie is an encrypted token holding only `{ v: 1, iat, exp }`. Changing `SESSION_SECRET` invalidates every session.
- **Versions pinned for reproducibility:** Playwright is pinned to 1.63.0 (`@playwright/test` and `playwright-core`) so the WebKit build matches what is installed; the qBittorrent container tag is pinned in `.env.example` (`5.2.3`, checked to exist in the linuxserver registry; bump on purpose).
- **No `msw`.** The mocked qBittorrent is a small local HTTP server (`tests/helpers/mock-qbit.ts`), which the prompt allows. It models login cookies, the 403 path, both pause/resume API generations, magnets that need metadata first, queueing, progress, and writes real files when a torrent finishes. The same server runs the end-to-end tests and `npm run dev:mock`.

## Security choices

- **Origin check is strict.** Every non-GET request must carry an `Origin` header equal to `PUBLIC_URL`'s origin; a missing header is rejected too (browsers always send it on `fetch` POST/DELETE). Combined with `SameSite=Lax`.
- **`Secure` cookie only when `PUBLIC_URL` is https.** Safari refuses `Secure` cookies on plain `http://localhost`, which would break local development. Production is https, so the flag is on.
- **Login rate limit is in memory** (5 failures per IP per 15 minutes). The app is a single process, so there is nothing to share; a restart clears it. Behind Caddy the right-most `X-Forwarded-For` entry is used (Caddy overwrites incoming values); set `TRUST_PROXY=false` if you ever run without it.
- **CSP:** `script-src 'self' 'nonce-…' 'strict-dynamic'` (no inline scripts without the nonce). `style-src` keeps `'unsafe-inline'` because React sets `style=""` attributes (the progress bar width); styles cannot run code.
- **A fourth network.** The prompt asks for two networks. qBittorrent needs internet access to find peers, but the `internal` network is `internal: true` (no route out), so qBittorrent is also attached to an `egress` network that nothing else uses. The web interface is still published nowhere.
- **qBittorrent never has a default or temporary password.** The linuxserver image prints a random temporary password on first start, which a one-shot script cannot read. Instead `qbit-init seed` runs *before* the engine starts and writes the WebUI credentials (PBKDF2-HMAC-SHA512, 100 000 iterations, qBittorrent's own format) into `qBittorrent.conf`; `qbit-init apply` runs after it is healthy and sets the rest through the API. If an engine already exists with another password, pass it once as `QBIT_TEMP_PASSWORD`. The password format was **verified against a real qBittorrent 4.6.3** (`npm run test:live`): login with the seeded password works. The config location `/config/qBittorrent/qBittorrent.conf` is the one linuxserver documents; the seed also writes the `--profile` layout (`…/config/qBittorrent.conf`) because it is harmless if unused. **Not testable here:** the linuxserver container itself.

## Behaviour the prompt left open

- **`GET /api/torrents` returns `{ downloads, notices }`.** A magnet that turns out too big is deleted (with its files), so its card would vanish without a trace. The reason is kept in `DATA_DIR/notices.json` (at most 20 entries, a week) and shown as a "Removed" card with a Dismiss button (`DELETE /api/torrents/<hash>` dismisses it). The `Download` type has one optional extra field, `message`, for the plain-words explanation of stalled and error states.
- **Size limits for magnets** are enforced every time the list is polled (so the card disappears within about two seconds of the metadata arriving) and again by the worker. Finished downloads are never rejected by limits, only counted toward usage.
- **Quota counting** is the sum of the sizes of everything in the list (what the app has committed to), not a disk walk. Free disk space is measured with `statfs` on the downloads folder.
- **Hashes:** v1 info-hashes are SHA-1; a v2-only torrent is identified by the first 160 bits of its SHA-256, which is how qBittorrent lists it. Hybrid magnets use the v1 hash.
- **Zip downloads** use `archiver` in store mode and stream; nothing is written to disk. They have no `Content-Length` and no Range support (the zip is generated on the fly).

## Saving to the iPhone Files app

What was checked, and how:

1. **Files are sent as `application/octet-stream`** (zip as `application/zip`), always with `Content-Disposition: attachment; filename="<ascii>"; filename*=UTF-8''<encoded>`. **Why:** the first version used the real type (`video/x-matroska`). In WebKit (Playwright, an iPhone 15 profile) that navigation did **not** start a download: the browser handed the video to its media handler ("Plug-in handled load"), requested byte ranges and stayed on the `/dl/…` page, even though the header said `attachment`. With `application/octet-stream` the same navigation fires a download with the right file name. Playing audio, video, images and PDFs inline on a navigation is browser behaviour that `attachment` does not reliably override, so the generic type is the safe choice; the file name still gives Files its icon.
2. **Range requests (206), `Content-Length`, `Content-Range`, 416** are implemented and tested, so Safari can resume and handle multi-gigabyte files. Caddy does not compress `/dl/*`, which would drop `Content-Length`.
3. **No cookie is needed** for `/dl/<token>`: a Home Screen app has its own cookie jar, separate from Safari's. The signed token alone authorises the download.
4. **Button behaviour:** the app asks `POST …/link` for a short-lived link and navigates to it (`window.location.assign`). Under the button a permanent **Open in Safari** link (`target=_blank`) opens the same link in Safari; in the Home Screen app its text says it works even if saving inside the app does not.
5. **Not testable here:** the behaviour of an attachment navigation inside a *standalone* Home Screen app on a current iOS version, and a real 4 GB+ transfer on an iPhone. The WebKit engine result above is the closest check available. Because that cannot be confirmed without a phone, the fallback is always visible after tapping Save, not only on failure. If saving inside the Home Screen app misbehaves on your iOS version, tell the app to always open Safari by changing `save()` in `components/DownloadCard.tsx` to `window.open(url, '_blank')`.

## Things worth knowing

- The compose file was written carefully but **not run** (no Docker daemon here). CI validates `docker compose config` and builds the image; the first real start is on your server (DEPLOY.md).
- `npm run test:live` was run here against a real `qbittorrent-nox` 4.6.3: sign-in with the seeded password, every preference the app sets (all key names exist and round-trip), adding a `.torrent` whose content is already on disk (the engine verifies it and reports it complete, no peers needed), our computed info-hash equals the engine's, streaming with Range from a real path, pause/resume (4.x API), cancel/remove deleting the files. The 5.x `stop`/`start` calls are covered by the mocked engine only.
- Downloading a real torrent from real peers (the optional "Creative Commons film" check) needs a network that allows peer traffic and was not part of the automated run.
