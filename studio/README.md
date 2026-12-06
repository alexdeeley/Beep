# studio.deeley.org

A shared digital art studio. People open a public room and work together on one big, persistent canvas, with an emphasis on texture, pattern, colour, repetition and geometry. There are no scores, no accounts and no room codes.

It runs on Cloudflare: one Worker, one Durable Object for the room list and one Durable Object per room. Nothing else to create, host or pay for beyond a Cloudflare account. (The original zero-dependency Node server is still here as `server.js`; see "Self-hosting" at the end.)

## Run it

```bash
npm install
npm run dev            # the real Workers runtime on http://localhost:8787
npm test               # protocol tests: real runtime, real WebSockets, 100+ checks
```

`npm test` starts `wrangler dev` itself (three times: the main run, a restart to prove persistence, and one with small limits to prove tidying), so there is nothing to set up. The two-browser test (a desktop and a phone using the real page) needs Playwright and a Chromium:

```bash
PW=/path/to/playwright/index.mjs CHROMIUM_PATH=/path/to/chromium node dev/browser-test.mjs
```

## Deploy

From GitHub (no tools needed): **Actions → Deploy Cloudflare Workers → Run workflow → `studio`**. It installs, runs the tests, deploys, and checks `https://studio.deeley.org/healthz`. It uses the same repository secrets as the other apps (`CLOUDFLARE_API` or `CLOUDFLARE_API_TOKEN`, and `CLOUDFLARE_ACCOUNT_ID`). The `studio.deeley.org` custom domain is created by the first deploy (allow a minute); the `deeley.org` zone must be on the same Cloudflare account.

Or from a terminal: `npx wrangler login` once, then `npm run deploy`.

There is no data to migrate or back up by hand: each room's artwork lives in its own Durable Object's SQLite storage. Cloudflare keeps it across deploys.

## How it is built

```
Browser ──► Worker (src/worker.js)
              │  /ws              ─► Directory object  (the room list)
              │  /ws?room=<id>    ─► Room object       (that room's artwork)
              │  /thumb/<id>      ─► Directory object  (the preview image)
              │  everything else  ─► static files in ./public
```

**Worker** (`src/worker.js`). Serves the page and its scripts, hands each WebSocket to the right object, serves thumbnails, and refuses sockets opened from any other website (the `Origin` must be this site).

**Directory** (`src/directory.js`). One object that knows every room: name, creator, mark count, last change, thumbnail, and a live head-count that each room reports. It creates rooms (and enforces six per address per hour), pushes the room list to everyone looking at the directory page (at most every 700 ms), and forgets user rooms nobody ever drew in after a week. Data: SQLite tables `rooms`, `thumbs`, `creates`.

**Room** (`src/room.js`). One object per room, created the first time someone opens it. It holds the room's marks, layers, trash, chat and activity feed in SQLite (`ops`, `meta`, `chat`, `feed`), validates and orders every mark, relays cursors and in-progress strokes, enforces undo ownership, and streams the whole canvas to anyone who joins (in messages of about 600 KB, so a canvas full of large fills never exceeds the 1 MiB socket limit). Marks are one row each, so a quiet room costs nothing: the object hibernates and wakes with its state a query away.

**The page switches sockets.** The page keeps one WebSocket at a time: to the directory while you browse, to the room (`/ws?room=<id>`) while you are inside one. `public/app/net.js` swaps them when you enter or leave a room, and reconnects to the right one if the network drops. The pings are a fixed string answered by the platform without waking the object, so idle rooms really do hibernate.

**Tidying.** Undone marks, marks buried under a "clear", and marks on layers that were deleted are dropped once they make up more than half of a room's rows (checked at most every 30 seconds, and only above 2,000 rows), the same rule the Node server applied to its log. Deleted layers stay restorable (the last five).

## How it works (the page)

**Operations, not pixels.** Every mark is a small, deterministic operation: a stroke's points plus its brush, settings and random seed, a shape, a generator's parameters, or a compressed fill mask. Each client renders the same operation identically, so the network only carries a few hundred bytes per mark.

**Ordering.** The server gives each operation a sequence number. Your own marks appear instantly. If someone else's mark arrives that the server ordered beneath yours, only the overlapping tiles are re-rendered, so every screen ends up identical.

**Undo.** Undo and redo only retract your own marks. The server enforces this using a persistent per-browser id, so your undo history survives reloads. Clearing a layer is an ordinary mark too, so it can be undone.

**Rendering.** The canvas is effectively infinite: 512 px tiles per layer are created as needed. Undo re-renders only the affected tiles. Expensive marks such as generators and fills are cached.

**Live collaboration.** Strokes stream to everyone while they are being drawn, alongside named cursors. Chat and a gentle activity feed are included.

**Persistence.** Everything a room needs is in its Durable Object's SQLite database: nothing is held only in memory, so rooms and artwork outlive everyone leaving, restarts and deploys.

**Local recovery.** IndexedDB caches each room for an instant reopen. It also keeps marks that never reached the server and resends them on reconnect, and it stores your private snapshot gallery.

**Limits** (top of `server.js`): rooms per IP per hour, total rooms, points per stroke, operation size, operations per second per connection, live operations per room, layers, chat rate, and a size cap on each room's log. Every operation is validated on the server.

## Limits

Set at the top of `src/shared.js`; every mark is validated on the server.

| Limit | Value |
|---|---|
| Rooms in the studio | 400 |
| New rooms per address per hour | 6 |
| People in one room | 60 |
| Marks per second per connection | 40 (bursts of 120; a fill costs 6) |
| Points in one stroke | 12,000 numbers |
| Size of one mark | 400 KB |
| Live marks per room | 60,000 |
| Stored marks per room | 120 MB |
| Layers per room | 24 |
| Chat | 300 characters, 20 messages a minute |
| Thumbnail | 90 KB, one every 5 seconds per connection |

## Files

```
src/worker.js         Worker: routes, static files, thumbnails, socket origin check
src/room.js           Room Durable Object: marks, layers, chat, cursors, tidying (SQLite)
src/directory.js      Directory Durable Object: room list, head-counts, thumbnails, creation
src/shared.js         Limits, validation, helpers shared by both objects
wrangler.jsonc        Worker, assets, the two objects, studio.deeley.org custom domain
public/index.html     Markup and all styles
public/app/
  main.js             App: directory, studio UI, input, collaboration, layers, export
  net.js              WebSocket client (reconnecting, per-room socket, outbox) and IndexedDB helpers
  engine.js           Tiled layers, op rasterisation, symmetry, partial rebuilds, compositing
  brushes.js          About 50 deterministic brushes: basic, pattern, texture, organic, pixel
  shapes.js           Shapes, geometric constructions, pixel shapes
  gens.js             12 generators (noise, mandala, fractal, marble, Voronoi, topo, halftone…)
  paint.js            Solid, gradient, seamless pattern tiles, procedural texture tiles
  colorui.js          Colour wheel, HSV/RGB/HEX, palettes, gradients, paint types
  tools.js            Tool registry, defaults, live tool previews
  util.js             Seeded random numbers, periodic noise, colour maths, palettes
dev/test.mjs          Protocol tests against the real runtime
dev/browser-test.mjs  Two browsers (desktop + phone) using the real page
server.js             The original Node server (self-hosting alternative, see below)
```

## Keyboard (desktop)

`⌘/Ctrl+Z` undo · `⇧⌘Z` redo · `[` `]` brush size · `X` swap colours · `Space`+drag pan · scroll to pan, pinch or `Ctrl`+scroll to zoom · `0` fit · `1` 100% · `F` view mode · `B P N M S E` brushes · `L R O` shapes · `G` fill · `I` picker (or `Alt`+click) · `Esc` cancel

## Touch

One finger draws. Two fingers pinch and pan. A two-finger tap undoes and a three-finger tap redoes. Once an Apple Pencil has been used, fingers only pan and zoom, so your palm can rest on the screen. Size and opacity sliders sit on the left edge.

## Self-hosting (the original Node server)

`server.js` is the original single-process Node server (Node 18+, no dependencies): the same page and the same protocol, with rooms kept as files on disk. It is not used by the Cloudflare deployment and is kept for anyone who would rather run it on their own machine:

```bash
node server.js            # http://localhost:8080
```

`PORT`, `HOST`, `DATA_DIR`, `NODE_ENV` and `TRUST_PROXY` configure it; put Caddy or nginx in front for HTTPS (WebSocket upgrade headers are required), or `docker build -t studio . && docker run -p 8080:8080 -v studio-data:/data studio`. The page works unchanged against either.
