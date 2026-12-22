// Draws the launch artwork: typography only, no logo. Run again after changing the design.
import sharp from 'sharp';
import { mkdirSync } from 'node:fs';

const svg = (n) => `<svg xmlns="http://www.w3.org/2000/svg" width="${n}" height="${n}" viewBox="0 0 3000 3000">
<rect width="3000" height="3000" fill="#000"/>
<rect x="150" y="150" width="2700" height="2700" fill="none" stroke="#fff" stroke-width="18"/>
<g font-family="Georgia, 'DejaVu Serif', 'Times New Roman', serif" fill="#fff">
<text x="270" y="1000" font-size="560" font-weight="700" letter-spacing="-14">How</text>
<text x="270" y="1560" font-size="560" font-weight="700" letter-spacing="-14" fill="#d4ff3a">To</text>
<text x="270" y="2120" font-size="560" font-weight="700" letter-spacing="-14">Be</text>
<text x="280" y="2460" font-size="170" font-style="italic" font-weight="400">with Alex Deeley</text>
</g></svg>`;

mkdirSync('public/artwork', { recursive: true });
await sharp(Buffer.from(svg(3000))).png({ compressionLevel: 9, palette: true }).toFile('public/artwork/placeholder.png');
await sharp(Buffer.from(svg(3000))).resize(600, 600).png({ compressionLevel: 9 }).toFile('public/artwork/placeholder-600.png');
console.log('placeholder artwork written');
