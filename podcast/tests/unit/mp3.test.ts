import { describe, expect, it } from 'vitest';
import { inspectMp3 } from '../../src/worker/mp3';
import { makeMp3 } from '../helpers/mp3';

describe('inspectMp3', () => {
  it('measures constant-bitrate audio from its size', () => {
    const f = makeMp3({ frames: 1000 });
    const r = inspectMp3(f.subarray(0, 8192), f.length);
    expect(r).toMatchObject({ ok: true, bitrate: 128000, sampleRate: 44100, vbr: false });
    if (r.ok) expect(r.durationSeconds).toBe(Math.round((1000 * 417 * 8) / 128000));
  });
  it('uses the Xing frame count for variable-bitrate files', () => {
    const f = makeMp3({ frames: 1000, xing: true, totalFramesInXing: 2000 });
    const r = inspectMp3(f.subarray(0, 8192), f.length);
    expect(r.ok && r.vbr).toBe(true);
    if (r.ok) expect(r.durationSeconds).toBe(Math.round((2000 * 1152) / 44100));
  });
  it('skips an ID3v2 tag at the start', () => {
    const f = makeMp3({ frames: 600, id3: true });
    const r = inspectMp3(f.subarray(0, 16384), f.length);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.durationSeconds).toBe(Math.round((600 * 417 * 8) / 128000));
  });
  it('rejects files that are not MP3 audio', () => {
    const junk = new Uint8Array(5000).map((_, i) => (i * 31) % 251);
    expect(inspectMp3(junk, junk.length).ok).toBe(false);
    const text = new TextEncoder().encode('hello world, definitely not audio '.repeat(100));
    expect(inspectMp3(text, text.length).ok).toBe(false);
  });
  it('rejects a single stray sync byte pattern', () => {
    const b = new Uint8Array(4000); b[100] = 0xff; b[101] = 0xfb; b[102] = 0x90; b[103] = 0x44;
    expect(inspectMp3(b, b.length).ok).toBe(false);
  });
  it('rejects audio that is far too short', () => {
    const f = makeMp3({ frames: 3 });
    expect(inspectMp3(f, f.length).ok).toBe(false);
  });
});
