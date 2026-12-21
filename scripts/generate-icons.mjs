import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const outDir = join(__dirname, '..', 'public');
mkdirSync(outDir, { recursive: true });

const BG = [0x0b, 0x0c, 0x0e];
const RING = [0xf4, 0xf5, 0xf7];
const DOT = [0xc8, 0x5a, 0x32];
const TICK = [0x9a, 0xa0, 0xaa];

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tag = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0);
  return Buffer.concat([len, tag, data, crc]);
}

function encodePng(size, rgba) {
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // 8-bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay), 0, 1);
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function blend(dst, idx, src, alpha) {
  if (alpha <= 0) return;
  const inv = 1 - alpha;
  dst[idx] = Math.round(dst[idx] * inv + src[0] * alpha);
  dst[idx + 1] = Math.round(dst[idx + 1] * inv + src[1] * alpha);
  dst[idx + 2] = Math.round(dst[idx + 2] * inv + src[2] * alpha);
}

function renderIcon(size, markScale) {
  const rgba = Buffer.alloc(size * size * 4);
  const aa = 108 / size;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = (y * size + x) * 4;
      rgba[idx] = BG[0];
      rgba[idx + 1] = BG[1];
      rgba[idx + 2] = BG[2];
      rgba[idx + 3] = 255;

      // Map pixel center into the 108x108 reticle coordinate space with optional safe-zone scale.
      const sx = ((x + 0.5) / size - 0.5) / markScale * 108 + 54;
      const sy = ((y + 0.5) / size - 0.5) / markScale * 108 + 54;
      const distCenter = Math.hypot(sx - 54, sy - 54);
      const pixelUnit = aa / markScale;

      const dTick = Math.min(
        sdSegment(sx, sy, 54, 22, 54, 30),
        sdSegment(sx, sy, 54, 78, 54, 86),
        sdSegment(sx, sy, 22, 54, 30, 54),
        sdSegment(sx, sy, 78, 54, 86, 54)
      ) - 1.75;
      blend(rgba, idx, TICK, clamp(0.5 - dTick / pixelUnit, 0, 1));

      const dRing = Math.abs(distCenter - 24) - 2;
      blend(rgba, idx, RING, clamp(0.5 - dRing / pixelUnit, 0, 1));

      const dDot = distCenter - 10;
      blend(rgba, idx, DOT, clamp(0.5 - dDot / pixelUnit, 0, 1));
    }
  }

  return encodePng(size, rgba);
}

const targets = [
  { name: 'icon-192.png', size: 192, scale: 1.0 },
  { name: 'icon-512.png', size: 512, scale: 1.0 },
  { name: 'icon-maskable-512.png', size: 512, scale: 0.72 },
  { name: 'apple-touch-icon.png', size: 180, scale: 0.92 }
];

for (const target of targets) {
  const path = join(outDir, target.name);
  writeFileSync(path, renderIcon(target.size, target.scale));
  console.log(`Generated ${target.name} (${target.size}x${target.size})`);
}
