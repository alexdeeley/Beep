# studio.deeley.org

A shared digital art studio. People open a public room and work together on one big, persistent canvas, with an emphasis on texture, pattern, colour, repetition and geometry. There are no scores, no accounts and no room codes.

## Run it

```bash
node server.js            # needs Node 18 or newer; there is nothing to npm install
# open http://localhost:8080
```

Environment variables:

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8080` | HTTP and WebSocket port |
| `HOST` | `0.0.0.0` | Address to bind to |
| `DATA_DIR` | `./data` | Where rooms and artwork are stored. Back this folder up. |
| `NODE_ENV` | | Set to `production` to cache `index.html` in memory |
| `TRUST_PROXY` | `1` | Read the client IP from `X-Forwarded-For`. Set to `0` if there is no proxy in front. |

## Deploy

The server is one long-running Node process. It serves the page and the WebSocket endpoint `/ws` on the same port, so it needs a host that runs Node: a small VPS, Fly.io, Render, Railway or similar. Static hosting such as Cloudflare Pages can't run it. You can still put Cloudflare's proxy in front, because Cloudflare passes WebSockets through.

**systemd + Caddy (simplest on a VPS)**

```ini
# /etc/systemd/system/studio.service
[Service]
WorkingDirectory=/opt/studio
ExecStart=/usr/bin/node server.js
Environment=PORT=8080 NODE_ENV=production DATA_DIR=/var/lib/studio
Restart=always
User=www-data
[Install]
WantedBy=multi-user.target
```

```
# Caddyfile (Caddy proxies WebSockets automatically and sets up HTTPS)
studio.deeley.org {
  reverse_proxy localhost:8080
}
```

**nginx**: the WebSocket upgrade headers are required.

```nginx
location / {
  proxy_pass http://127.0.0.1:8080;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_read_timeout 1h;
}
```

**Docker**: `docker build -t studio . && docker run -p 8080:8080 -v studio-data:/data studio`

## How it works

**Operations, not pixels.** Every mark is a small, deterministic operation: a stroke's points plus its brush, settings and random seed, a shape, a generator's parameters, or a compressed fill mask. Each client renders the same operation identically, so the network only carries a few hundred bytes per mark.

**Ordering.** The server gives each operation a sequence number. Your own marks appear instantly. If someone else's mark arrives that the server ordered beneath yours, only the overlapping tiles are re-rendered, so every screen ends up identical.

**Undo.** Undo and redo only retract your own marks. The server enforces this using a persistent per-browser id, so your undo history survives reloads. Clearing a layer is an ordinary mark too, so it can be undone.

**Rendering.** The canvas is effectively infinite: 512 px tiles per layer are created as needed. Undo re-renders only the affected tiles. Expensive marks such as generators and fills are cached.

**Live collaboration.** Strokes stream to everyone while they are being drawn, alongside named cursors. Chat and a gentle activity feed are included.

**Persistence.** Each room has an append-only event log on disk that is compacted automatically, plus a meta file and a thumbnail for the directory. Rooms and artwork outlive everyone leaving and server restarts.

**Local recovery.** IndexedDB caches each room for an instant reopen. It also keeps marks that never reached the server and resends them on reconnect, and it stores your private snapshot gallery.

**Limits** (top of `server.js`): rooms per IP per hour, total rooms, points per stroke, operation size, operations per second per connection, live operations per room, layers, chat rate, and a size cap on each room's log. Every operation is validated on the server.

## Files

```
server.js            Node server: HTTP, hand-rolled WebSocket, rooms, persistence, validation
public/index.html    Markup and all styles
public/app/
  main.js            App: directory, studio UI, input, collaboration, layers, export
  engine.js          Tiled layers, op rasterisation, symmetry, partial rebuilds, compositing
  brushes.js         About 50 deterministic brushes: basic, pattern, texture, organic, pixel
  shapes.js          Shapes, geometric constructions, pixel shapes
  gens.js            12 generators (noise, mandala, fractal, marble, Voronoi, topo, halftone…)
  paint.js           Solid, gradient, seamless pattern tiles, procedural texture tiles
  colorui.js         Colour wheel, HSV/RGB/HEX, palettes, gradients, paint types
  tools.js           Tool registry, defaults, live tool previews
  net.js             WebSocket client (reconnecting, outbox) and IndexedDB helpers
  util.js            Seeded random numbers, periodic noise, colour maths, palettes
```

## Keyboard (desktop)

`⌘/Ctrl+Z` undo · `⇧⌘Z` redo · `[` `]` brush size · `X` swap colours · `Space`+drag pan · scroll to pan, pinch or `Ctrl`+scroll to zoom · `0` fit · `1` 100% · `F` view mode · `B P N M S E` brushes · `L R O` shapes · `G` fill · `I` picker (or `Alt`+click) · `Esc` cancel

## Touch

One finger draws. Two fingers pinch and pan. A two-finger tap undoes and a three-finger tap redoes. Once an Apple Pencil has been used, fingers only pan and zoom, so your palm can rest on the screen. Size and opacity sliders sit on the left edge.
