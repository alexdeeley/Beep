// WebSocket client with automatic reconnection, an outbox for unconfirmed ops,
// and IndexedDB storage for local recovery (cached rooms, unsent ops, personal gallery).
//
// There is one socket at a time: to the directory (/ws) while you browse rooms,
// and to the room itself (/ws?room=<id>) while you are inside one. Entering or
// leaving a room swaps the socket; everything else (messages, reconnection, the
// outbox of unconfirmed marks) works the same on either.

export class Net {
  constructor() {
    this.ws = null; this.handlers = {}; this.backoff = 500; this.connected = false;
    this.outbox = new Map(); // op id -> op (unacked)
    this.helloMsg = null; this.room = null; this.wantDir = false; this.closedByUs = false;
    this.connect();
    addEventListener('online', () => { if (!this.connected) this.connect(true); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && !this.connected) this.connect(true); });
  }
  on(type, fn) { (this.handlers[type] ||= []).push(fn); }
  emit(type, msg) { for (const f of this.handlers[type] || []) f(msg); }
  url() { return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws' + (this.room ? '?room=' + encodeURIComponent(this.room) : ''); }
  /** Drop the current socket without treating it as a failure, and open the one that now matches (directory or room). */
  switchSocket() {
    clearTimeout(this.timer); clearInterval(this.pinger);
    const old = this.ws;
    if (old) { old.onopen = old.onmessage = old.onclose = old.onerror = null; try { old.close(); } catch { } }
    this.ws = null; this.connected = false; this.backoff = 500;
    this.connect();
  }
  connect(now) {
    clearTimeout(this.timer);
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;
    let ws; try { ws = new WebSocket(this.url()); } catch { return this.retry(); }
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true; this.backoff = 500; this.emit('status', 'online');
      if (this.helloMsg) this.send(this.helloMsg);
      if (this.room) this.send({ type: 'join', room: this.room });
      else if (this.wantDir) this.send({ type: 'dir' });
      // A fixed ping, so an idle connection can be answered without waking the server (the reply carries no time; we time it ourselves).
      clearInterval(this.pinger); this.pinger = setInterval(() => { this.pingAt = Date.now(); this.send({ type: 'ping' }); }, 20000);
    };
    ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.type === 'ack') this.outbox.delete(m.id);
      if (m.type === 'nack') this.outbox.delete(m.id);
      if (m.type === 'pong') this.latency = Date.now() - (this.pingAt || Date.now());
      this.emit(m.type, m); };
    ws.onclose = () => { this.connected = false; clearInterval(this.pinger); this.emit('status', 'offline'); if (!this.closedByUs) this.retry(); };
    ws.onerror = () => { try { ws.close(); } catch { } };
    void now;
  }
  retry() { clearTimeout(this.timer); this.timer = setTimeout(() => this.connect(), this.backoff); this.backoff = Math.min(10000, this.backoff * 1.7); }
  send(obj) { if (this.ws && this.ws.readyState === 1) { this.ws.send(JSON.stringify(obj)); return true; } return false; }
  hello(name, cid) { this.helloMsg = { type: 'hello', name, cid }; this.send(this.helloMsg); }
  join(room) { const moving = this.room !== room; this.room = room; this.wantDir = false; if (moving) this.switchSocket(); else this.send({ type: 'join', room }); }
  leave() { if (!this.room) return; this.room = null; this.send({ type: 'leave' }); this.switchSocket(); }
  dir(on) { this.wantDir = on; this.send({ type: on ? 'dir' : 'undir' }); }
  sendOp(op) { this.outbox.set(op.id, op); this.send({ type: 'op', op: strip(op) }); }
  resendOutbox() { for (const op of this.outbox.values()) this.send({ type: 'op', op: strip(op) }); }
}

/** Remove client-only fields (prefixed with _) before sending/storing. */
export function strip(op) { const o = {}; for (const k in op) if (k[0] !== '_') o[k] = op[k]; return o; }

// ---------------------------------------------------------------- IndexedDB
let dbp = null;
function db() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open('studio-deeley', 2);
    r.onupgradeneeded = () => { const d = r.result; for (const s of ['rooms', 'pending', 'gallery']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, s === 'gallery' ? { keyPath: 'id', autoIncrement: true } : undefined); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }).catch(() => null);
  return dbp;
}
async function tx(store, mode, fn) {
  const d = await db(); if (!d) return null;
  return new Promise((res) => { try { const t = d.transaction(store, mode), s = t.objectStore(store); const r = fn(s); t.oncomplete = () => res(r && r.result !== undefined ? r.result : null); t.onerror = () => res(null); } catch { res(null); } });
}
export const idb = {
  put: (store, key, val) => tx(store, 'readwrite', s => key == null ? s.put(val) : s.put(val, key)),
  get: (store, key) => tx(store, 'readonly', s => s.get(key)),
  del: (store, key) => tx(store, 'readwrite', s => s.delete(key)),
  all: (store) => tx(store, 'readonly', s => s.getAll()),
};
