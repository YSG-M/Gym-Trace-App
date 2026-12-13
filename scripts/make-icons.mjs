// Renders the app icons (PNG) from the favicon design without any image dependency:
// a #285A43 rounded square with the white barbell strokes of frontend/public/favicon.svg.
// Usage: node scripts/make-icons.mjs  → frontend/public/icons/*.png (commit the output).
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const OUT = 'frontend/public/icons';
const BG = [0x28, 0x5a, 0x43];
const FG = [0xff, 0xff, 0xff];
// Favicon geometry in a 32-unit box: capsules (x1,y1,x2,y2), stroke 2.4.
const STROKES = [
  [8, 13, 8, 19],
  [11, 11, 11, 21],
  [21, 11, 21, 21],
  [24, 13, 24, 19],
  [11, 16, 21, 16],
];
const STROKE = 2.4;

function distToSeg(px, py, [x1, y1, x2, y2]) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function insideRoundRect(x, y, size, r) {
  const cx = Math.min(Math.max(x, r), size - r);
  const cy = Math.min(Math.max(y, r), size - r);
  return Math.hypot(x - cx, y - cy) <= r;
}

/** maskable: full-bleed background, glyph scaled into the 80 % safe zone. */
function render(size, { maskable = false } = {}) {
  const px = Buffer.alloc(size * size * 4);
  const SS = 4;
  const glyphScale = maskable ? 0.8 : 1;
  const radius = maskable ? 0 : (7 / 32) * size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let bg = 0;
      let fg = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const fx = x + (sx + 0.5) / SS;
          const fy = y + (sy + 0.5) / SS;
          if (!maskable && !insideRoundRect(fx, fy, size, radius)) continue;
          bg++;
          // Map to the 32-unit favicon box (centered, scaled for maskable).
          const u = ((fx / size - 0.5) / glyphScale + 0.5) * 32;
          const v = ((fy / size - 0.5) / glyphScale + 0.5) * 32;
          if (STROKES.some((s) => distToSeg(u, v, s) <= STROKE / 2)) fg++;
        }
      }
      const n = SS * SS;
      const a = bg / n;
      const f = bg ? fg / bg : 0;
      const i = (y * size + x) * 4;
      for (let c = 0; c < 3; c++) px[i + c] = Math.round(BG[c] * (1 - f) + FG[c] * f);
      px[i + 3] = Math.round(a * 255);
    }
  }
  return png(size, px);
}

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buf) {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/icon-192.png`, render(192));
writeFileSync(`${OUT}/icon-512.png`, render(512));
writeFileSync(`${OUT}/maskable-512.png`, render(512, { maskable: true }));
// iOS ignores transparency and rounds corners itself: full-bleed background.
writeFileSync(`${OUT}/apple-touch-icon-180.png`, render(180, { maskable: true }));
console.log('icons written to', OUT);
