// Generates PWA PNG icons at build time (no binary files in git).
// Design: espresso-brown tile (sandal palette, pops on busy home screens),
// caramel wallet with a gold ₹ coin popping out of the top + twinkle sparkles.
// Bold shapes only, no text, centrepiece inside the maskable safe zone.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
// 3x3 supersampling for smooth edges at every size.
function png(size, pixel) {
  const SS = 3;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1);
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const c = pixel((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size);
          r += c[0]; g += c[1]; b += c[2]; a += c[3];
        }
      }
      const n = SS * SS, i = row + 1 + x * 4;
      raw[i] = Math.round(r / n); raw[i + 1] = Math.round(g / n);
      raw[i + 2] = Math.round(b / n); raw[i + 3] = Math.round(a / n);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---- shape helpers (normalised 0..1 coordinates) ----
const inRoundRect = (x, y, x0, y0, x1, y1, r) => {
  const cx = Math.max(x0 + r, Math.min(x, x1 - r));
  const cy = Math.max(y0 + r, Math.min(y, y1 - r));
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r && x >= x0 && x <= x1 && y >= y0 && y <= y1;
};
const inCircle = (x, y, cx, cy, r) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
const distSeg = (x, y, x1, y1, x2, y2) => {
  const dx = x2 - x1, dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
};
const stroke = (x, y, pts, w) => {
  for (let i = 0; i < pts.length - 1; i++) {
    if (distSeg(x, y, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]) <= w) return true;
  }
  return false;
};
// 4-point twinkle sparkle
const inSparkle = (x, y, cx, cy, r) => {
  const dx = Math.abs(x - cx), dy = Math.abs(y - cy);
  return (dx / r + dy / (r * 0.22) <= 1) || (dx / (r * 0.22) + dy / r <= 1);
};
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));

// ---- palette (beige-brown-sandal) ----
const ESPRESSO = [59, 42, 30];
const BROWN = [96, 64, 40];
const CARAMEL = [201, 138, 75];
const CARAMEL_DARK = [169, 111, 56];
const CREAM = [255, 244, 224];
const GOLD = [242, 193, 78];
const GOLD_DARK = [217, 154, 43];
const ROSE = [232, 160, 140];

function pixel(x, y) {
  // Espresso -> brown diagonal gradient + warm glow top-right
  let rgb = mix(ESPRESSO, BROWN, Math.min(1, (x + y) / 1.6));
  const glow = Math.max(0, 1 - Math.hypot(x - 0.72, y - 0.24) / 0.55);
  rgb = mix(rgb, [150, 100, 58], glow * glow * 0.55);

  // Small coin peeking behind wallet (left)
  if (inCircle(x, y, 0.335, 0.40, 0.105)) rgb = GOLD_DARK;
  if (inCircle(x, y, 0.335, 0.40, 0.088)) rgb = mix(GOLD, CREAM, 0.25);

  // Main gold coin popping out of the wallet (centre-right)
  if (inCircle(x, y, 0.615, 0.335, 0.175)) rgb = GOLD_DARK;
  if (inCircle(x, y, 0.615, 0.335, 0.155)) rgb = GOLD;
  if (inCircle(x, y, 0.615, 0.335, 0.128)) rgb = mix(GOLD, CREAM, 0.35);
  // ₹ symbol on the coin (bold strokes, readable tiny)
  const cx = 0.615, cy = 0.335, s = 0.085;
  const rupee =
    stroke(x, y, [[cx - s * 0.62, cy - s * 0.78], [cx + s * 0.62, cy - s * 0.78]], 0.0135) ||
    stroke(x, y, [[cx - s * 0.62, cy - s * 0.40], [cx + s * 0.62, cy - s * 0.40]], 0.0135) ||
    stroke(x, y, [[cx - s * 0.40, cy - s * 0.78], [cx - s * 0.40, cy + s * 0.05]], 0.0135) ||
    stroke(x, y, [[cx - s * 0.40, cy - s * 0.40], [cx + s * 0.30, cy - s * 0.40], [cx + s * 0.42, cy - s * 0.05], [cx - s * 0.40, cy + s * 0.05]], 0.0135) ||
    stroke(x, y, [[cx - s * 0.05, cy + s * 0.05], [cx + s * 0.55, cy + s * 0.82]], 0.0145);
  if (rupee && inCircle(x, y, cx, cy, 0.15)) rgb = ESPRESSO;

  // Wallet shadow, then body
  if (inRoundRect(x, y, 0.185, 0.455, 0.835, 0.795, 0.085)) rgb = [38, 26, 18];
  if (inRoundRect(x, y, 0.17, 0.43, 0.82, 0.775, 0.085)) rgb = CARAMEL;
  // Wallet top opening band (darker), coins sit in it
  if (inRoundRect(x, y, 0.17, 0.43, 0.82, 0.545, 0.085) && y <= 0.545) rgb = CARAMEL_DARK;
  // Inner slot line under the opening
  if (inRoundRect(x, y, 0.215, 0.545, 0.775, 0.568, 0.012)) rgb = mix(CARAMEL_DARK, ESPRESSO, 0.35);
  // Card pocket on the right with gold clasp
  if (inRoundRect(x, y, 0.575, 0.585, 0.82, 0.725, 0.07)) rgb = mix(CARAMEL, CREAM, 0.38);
  if (inCircle(x, y, 0.685, 0.655, 0.042)) rgb = GOLD_DARK;
  if (inCircle(x, y, 0.685, 0.655, 0.030)) rgb = GOLD;
  // Stitching dots along wallet bottom (subtle, cream)
  for (let i = 0; i < 7; i++) {
    if (inCircle(x, y, 0.245 + i * 0.075, 0.735, 0.0085)) rgb = mix(CREAM, CARAMEL, 0.25);
  }

  // Twinkles (Samvel's favourite) — inside maskable safe zone
  if (inSparkle(x, y, 0.235, 0.265, 0.052)) rgb = CREAM;
  if (inSparkle(x, y, 0.845, 0.255, 0.040)) rgb = GOLD;
  if (inSparkle(x, y, 0.155, 0.565, 0.030)) rgb = ROSE;

  return [...rgb, 255];
}
mkdirSync('public/icons', { recursive: true });
for (const [name, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['maskable-512.png', 512], ['apple-touch-icon.png', 180]]) {
  writeFileSync(`public/icons/${name}`, png(size, pixel));
}
console.log('PWA icons generated');
