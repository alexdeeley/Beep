// Builds small, valid MPEG-1 Layer III files (128 kbps, 44.1 kHz) for tests. No real audio: silent frames are enough
// for the parser, the byte-range checks and the feed.
const FRAME = 417; // floor(144 * 128000 / 44100), no padding

const frameHeader = () => new Uint8Array([0xff, 0xfb, 0x90, 0x44]); // MPEG1, L3, no CRC, 128k, 44.1k, stereo

export function makeMp3(opts: { frames: number; xing?: boolean; id3?: boolean; totalFramesInXing?: number }): Uint8Array {
  const parts: Uint8Array[] = [];
  if (opts.id3) {
    const body = new Uint8Array(1000); // padding-only tag
    const h = new Uint8Array(10); h.set([0x49, 0x44, 0x33, 4, 0, 0]);
    h[6] = (body.length >> 21) & 0x7f; h[7] = (body.length >> 14) & 0x7f; h[8] = (body.length >> 7) & 0x7f; h[9] = body.length & 0x7f;
    parts.push(h, body);
  }
  for (let i = 0; i < opts.frames; i++) {
    const f = new Uint8Array(FRAME); f.set(frameHeader());
    if (i === 0 && opts.xing) { // Xing header sits after the 32-byte stereo side info
      const x = 4 + 32; f.set([0x58, 0x69, 0x6e, 0x67], x); f.set([0, 0, 0, 1], x + 4);
      const n = opts.totalFramesInXing ?? opts.frames; f.set([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255], x + 8);
    }
    parts.push(f);
  }
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
