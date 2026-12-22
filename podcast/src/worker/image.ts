// Reads width/height straight from JPEG or PNG bytes, so the server does not have to trust what the browser says.
export type ImageInfo = { type: 'jpeg' | 'png'; width: number; height: number } | null;

export function imageInfo(b: Uint8Array): ImageInfo {
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    return { type: 'png', width: dv.getUint32(16), height: dv.getUint32(20) };
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1]!;
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      const len = (b[i + 2]! << 8) | b[i + 3]!;
      if ((m >= 0xc0 && m <= 0xcf) && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { type: 'jpeg', height: (b[i + 5]! << 8) | b[i + 6]!, width: (b[i + 7]! << 8) | b[i + 8]! };
      i += 2 + len;
    }
  }
  return null;
}

export function artworkProblem(info: ImageInfo, opts: { minSide?: number; maxSide?: number } = {}): string | null {
  if (!info) return 'That is not a JPEG or PNG image.';
  if (info.width !== info.height) return `Artwork must be square (this one is ${info.width} × ${info.height}).`;
  if (info.width < (opts.minSide ?? 1400)) return `Artwork must be at least ${opts.minSide ?? 1400} × ${opts.minSide ?? 1400} pixels (this one is ${info.width}).`;
  if (info.width > (opts.maxSide ?? 10000)) return `That image is very large (${info.width} px). Use one up to ${opts.maxSide ?? 10000} px.`;
  return null;
}
