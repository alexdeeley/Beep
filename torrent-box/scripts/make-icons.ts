// Regenerates the PNG icons from the SVG artwork below: npm run icons
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const ACCENT = '#ffe14a';
// A down arrow in a rounded square, accent on black. `pad` shrinks the artwork for the maskable icon's safe zone.
const svg = (size: number, pad: number, radius: number) => `
<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="${radius}" fill="#000"/>
  <g transform="translate(256 256) scale(${1 - pad}) translate(-256 -256)">
    <rect x="76" y="76" width="360" height="360" rx="84" fill="none" stroke="${ACCENT}" stroke-width="24"/>
    <path d="M256 138v178M178 250l78 78 78-78" fill="none" stroke="${ACCENT}" stroke-width="40" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M168 380h176" stroke="${ACCENT}" stroke-width="40" stroke-linecap="round"/>
  </g>
</svg>`;

const out = path.resolve('public/icons');
await fs.mkdir(out, { recursive: true });
const jobs: Array<[string, number, number, number]> = [
  ['icon-192.png', 192, 0, 96],
  ['icon-512.png', 512, 0, 112],
  ['icon-maskable-512.png', 512, 0.12, 0], // full-bleed square; the OS applies its own mask
  ['apple-touch-icon.png', 180, 0, 0], // iOS rounds the corners itself
];
for (const [name, size, pad, radius] of jobs) {
  await sharp(Buffer.from(svg(size, pad, radius))).png().toFile(path.join(out, name));
  console.log('wrote', name);
}
await fs.writeFile(path.join(out, 'icon.svg'), svg(512, 0, 112).trim());
// Next also looks for /apple-touch-icon.png and /favicon.ico at the root.
await fs.copyFile(path.join(out, 'apple-touch-icon.png'), path.resolve('public/apple-touch-icon.png'));
