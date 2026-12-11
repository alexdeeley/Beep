# Torrent Box

A private, single-user web app for your iPhone Home Screen. Upload a `.torrent` file or paste a magnet link; a **qBittorrent** engine on **your own server** does the downloading; when it finishes, one big button saves the file to the iPhone **Files** app.

The phone never runs a torrent engine. It is only a remote control and a download target.

> **Only download content you have permission to obtain** (Linux ISOs, Creative Commons media, your own files and the like). Torrent Box has no search, indexing or discovery of torrents of any kind, and never will.

## What it does

- Add by `.torrent` file (picked from the iOS Files picker) or magnet link, with validation and plain-words errors.
- Several downloads at once; extras queue. Live percentage, speed, time remaining, peers. Pause, resume, cancel.
- Finished downloads show **DOWNLOAD COMPLETE** and a **Save file to iPhone** button (per-file buttons and **Save all as ZIP** for multi-file torrents).
- Downloads are deleted automatically after `RETENTION_HOURS`, the oldest first when over the storage quota.
- High-contrast, large-type, one-handed interface; every control is at least 56 px tall; respects the notch and the reduced-motion setting.
- Installs to the Home Screen as a full-screen app (PWA).

## How it fits together

```
iPhone ──HTTPS──▶ Caddy ──▶ app (Next.js)  ──▶ qBittorrent Web API (private network only)
                              │                         │
                              └── reads ──▶ downloads ◀─┘          worker: retention, quota, orphan cleanup
```

| Part | Notes |
|---|---|
| `app/`, `components/` | Next.js (App Router), React, TypeScript strict. Route handlers all run on the Node.js runtime. |
| `lib/qbittorrent.ts` | Typed qBittorrent Web API v2 client: session handling, one re-login on 403, 5 s timeouts, pause/resume vs stop/start by API version. |
| `lib/signing.ts` | HMAC-signed, expiring download links that work without a cookie. |
| `worker/cleanup.ts` | Background job: retention, quota, orphan files. Decision logic is pure and tested (`lib/retention.ts`). |
| `scripts/qbit-init.ts` | Seeds qBittorrent's password before its first start and applies the app's preferences. |
| `docker-compose.yml`, `docker/` | Caddy (HTTPS), app, worker, qBittorrent (not published), one-shot setup services. |

There is no database: qBittorrent is the source of truth for torrents. The only thing the app remembers is why it removed a download on its own (`appdata/notices.json`).

## Run it on your computer (no Docker, no torrents)

Everything runs against a **fake qBittorrent** that simulates metadata, progress, pausing, finishing and real files:

```bash
npm install
npm run dev:mock        # http://localhost:3100 , password: letmein
```

Tune the simulation with `MOCK_META_MS`, `MOCK_SPEED_MBPS` and `MOCK_SIZE_MB`. Add a finished download to try saving:

```bash
curl -X POST localhost:3101/__mock/addComplete -d '{"hash":"1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a","name":"Demo.bin","files":[{"name":"Demo.bin","size":2000000}]}'
```

## Tests

| Command | What it covers |
|---|---|
| `npm run lint` · `npm run typecheck` | ESLint (Next.js rules) and strict TypeScript |
| `npm run test:unit` | magnet validation, info-hash of fixture torrents, every qBittorrent state, link signing/tampering/expiry, safe paths (`..`, absolute, symlinks), retention and quota with a fake clock, formatting, config errors, sessions, rate limiting, ranges |
| `npm run test:integration` | the route handlers and the worker against a mocked qBittorrent HTTP server: add by file and magnet, pause/resume on both API generations, delete, the 403 re-login, engine offline, auth required, rate limiting, `Origin` rejection, `/dl` with and without `Range` (200/206/416, `Content-Disposition` with a non-ASCII name), zip streaming, orphan cleanup |
| `npm run build && npm run test:e2e` | Playwright on an **iPhone 15** profile (WebKit): log in, add a magnet, watch progress, pause/resume, cancel with confirmation, completed card, saving a file under its real name, no sideways scroll, 56 px tap targets, axe accessibility checks |
| `npm run test:live` | **Optional**, skipped by default: drives the app against a **real** qBittorrent (`qbittorrent-nox` on your PATH, or the container from `docker-compose.test.yml`) |

CI (`.github/workflows/torrent-box-ci.yml`) runs lint, type check, unit, integration and end-to-end tests, and builds the Docker image.

## Deploy

Follow **[DEPLOY.md](DEPLOY.md)**: sizing, server hardening, Docker, firewall, DNS, `.env`, first start, installing on the iPhone, updating, backups and troubleshooting. Design choices and things that were checked (or could not be) are in **[DECISIONS.md](DECISIONS.md)**.

## Configuration

Every setting is in `.env.example`, with a comment each. They are validated with zod at startup; a wrong or missing value stops the app with a readable list of what to fix.

`npm run hash-password` prints the argon2id hash for `APP_PASSWORD_HASH`; `npm run gen-secrets` prints fresh `SESSION_SECRET`, `LINK_SECRET` and `QBIT_PASSWORD` values.
