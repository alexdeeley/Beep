// A small MP3 inspector: confirms the file really is MPEG audio and works out its length, without downloading all of it.
// It reads the ID3 tag, finds the first frame, and uses the Xing/Info/VBRI header when there is one (exact for variable bitrate),
// otherwise the bitrate and the file size (exact for constant bitrate).

const BR: Record<string, number[]> = {
  '1-3': [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  '1-2': [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  '1-1': [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  '2-1': [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  '2-2': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  '2-3': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const SR: Record<number, number[]> = { 1: [44100, 48000, 32000], 2: [22050, 24000, 16000], 25: [11025, 12000, 8000] };

interface Frame { version: 1 | 2 | 25; layer: 1 | 2 | 3; bitrate: number; sampleRate: number; length: number; samples: number; mono: boolean; crc: boolean }

function readFrame(b: Uint8Array, o: number): Frame | null {
  if (o + 4 > b.length || b[o] !== 0xff || (b[o + 1]! & 0xe0) !== 0xe0) return null;
  const v = (b[o + 1]! >> 3) & 3, l = (b[o + 1]! >> 1) & 3;
  if (v === 1 || l === 0) return null;
  const version = (v === 3 ? 1 : v === 2 ? 2 : 25) as 1 | 2 | 25;
  const layer = (4 - l) as 1 | 2 | 3;
  const bi = (b[o + 2]! >> 4) & 15, si = (b[o + 2]! >> 2) & 3, pad = (b[o + 2]! >> 1) & 1;
  if (bi === 0 || bi === 15 || si === 3) return null;
  const table = BR[`${version === 1 ? 1 : 2}-${layer}`]!;
  const bitrate = table[bi]! * 1000, sampleRate = SR[version]![si]!;
  const samples = layer === 1 ? 384 : layer === 3 && version !== 1 ? 576 : 1152;
  const length = layer === 1 ? (Math.floor((12 * bitrate) / sampleRate) + pad) * 4 : Math.floor(((layer === 3 && version !== 1 ? 72 : 144) * bitrate) / sampleRate) + pad;
  return { version, layer, bitrate, sampleRate, length, samples, mono: ((b[o + 3]! >> 6) & 3) === 3, crc: (b[o + 1]! & 1) === 0 };
}

const u32 = (b: Uint8Array, o: number) => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;
const tag = (b: Uint8Array, o: number, s: string) => o + s.length <= b.length && [...s].every((c, i) => b[o + i] === c.charCodeAt(0));

export type Mp3Info = { ok: true; durationSeconds: number; bitrate: number; sampleRate: number; vbr: boolean; mono: boolean } | { ok: false; reason: string };

/** `head` is the first part of the file (a few hundred KB is plenty), `totalSize` the whole file's size in bytes. */
export function inspectMp3(head: Uint8Array, totalSize: number): Mp3Info {
  let off = 0;
  if (tag(head, 0, 'ID3') && head.length >= 10) off = 10 + (((head[6]! & 0x7f) << 21) | ((head[7]! & 0x7f) << 14) | ((head[8]! & 0x7f) << 7) | (head[9]! & 0x7f)) + ((head[5]! & 0x10) ? 10 : 0);
  // find a frame that is followed by another valid frame (rules out stray 0xFF bytes in tags)
  let first: Frame | null = null, start = -1;
  for (let i = off; i < Math.min(head.length - 4, off + 65536); i++) {
    const f = readFrame(head, i);
    if (!f) continue;
    const next = i + f.length;
    if (next + 4 > head.length || readFrame(head, next)) { first = f; start = i; break; }
  }
  if (!first) return { ok: false, reason: 'This does not look like an MP3 file (no audio frames found).' };
  const side = first.version === 1 ? (first.mono ? 17 : 32) : first.mono ? 9 : 17;
  const x = start + 4 + (first.crc ? 2 : 0) + side;
  let frames = 0, vbr = false;
  if (tag(head, x, 'Xing') || tag(head, x, 'Info')) {
    vbr = tag(head, x, 'Xing');
    if (u32(head, x + 4) & 1) frames = u32(head, x + 8);
  } else if (tag(head, start + 36, 'VBRI')) { vbr = true; frames = u32(head, start + 36 + 14); }
  let duration: number;
  if (frames > 0) duration = (frames * first.samples) / first.sampleRate;
  else {
    const audioBytes = Math.max(0, totalSize - start - (totalSize > 128 ? 128 : 0)); // allow for a trailing ID3v1 tag
    duration = (audioBytes * 8) / first.bitrate;
  }
  if (!Number.isFinite(duration) || duration < 0.5) return { ok: false, reason: 'The audio is too short or unreadable.' };
  return { ok: true, durationSeconds: Math.round(duration), bitrate: first.bitrate, sampleRate: first.sampleRate, vbr, mono: first.mono };
}
