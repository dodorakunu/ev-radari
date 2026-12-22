import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const combined = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(combined), 0);
  return Buffer.concat([len, combined, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0; // filter none
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const cornerR = size * 0.22;

  const setPixel = (x, y, r, g, b, a = 255) => {
    const idx = (y * size + x) * 4;
    const alpha = a / 255;
    const prevA = rgba[idx + 3] / 255;
    const outA = alpha + prevA * (1 - alpha);
    if (outA <= 0) return;
    rgba[idx] = Math.round((r * alpha + rgba[idx] * prevA * (1 - alpha)) / outA);
    rgba[idx + 1] = Math.round((g * alpha + rgba[idx + 1] * prevA * (1 - alpha)) / outA);
    rgba[idx + 2] = Math.round((b * alpha + rgba[idx + 2] * prevA * (1 - alpha)) / outA);
    rgba[idx + 3] = Math.round(outA * 255);
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Rounded square SDF
      const cx = x + 0.5 - size / 2;
      const cy = y + 0.5 - size / 2;
      const half = size / 2 - cornerR;
      const dx = Math.max(Math.abs(cx) - half, 0);
      const dy = Math.max(Math.abs(cy) - half, 0);
      const dist = Math.hypot(dx, dy) - cornerR;
      if (dist > 0.7) continue;
      const bgAlpha = dist < -0.5 ? 255 : Math.round(Math.max(0, Math.min(1, 0.5 - dist)) * 255);

      // Deep slate -> subtle teal gradient background
      const t = (x + y) / (2 * size);
      const bgR = Math.round(11 + t * 10);
      const bgG = Math.round(22 + t * 28);
      const bgB = Math.round(42 + t * 24);
      setPixel(x, y, bgR, bgG, bgB, bgAlpha);

      // Normalized coordinates [-1, 1]
      const nx = (x + 0.5) / size * 2 - 1;
      const ny = (y + 0.5) / size * 2 - 1;

      // Radar rings centered at (0, 0.08)
      const rDist = Math.hypot(nx, ny - 0.05);
      for (const ringR of [0.76, 0.54]) {
        const ringDelta = Math.abs(rDist - ringR);
        if (ringDelta < 0.045) {
          const ra = Math.round((1 - ringDelta / 0.045) * 95);
          setPixel(x, y, 56, 189, 248, ra);
        }
      }

      // House roof (emerald gradient triangle): apex at (0, -0.52), base at y = -0.02, width = 0.56
      const inRoof = ny >= -0.54 && ny <= 0.0 && Math.abs(nx) <= (ny + 0.54) * 1.12;
      // House body: x in [-0.38, 0.38], y in [-0.02, 0.50]
      const inBody = ny >= -0.02 && ny <= 0.52 && Math.abs(nx) <= 0.39;
      // Door / window cutout
      const inWindow = ny >= 0.14 && ny <= 0.42 && Math.abs(nx) <= 0.14;

      if (inRoof || (inBody && !inWindow)) {
        const grad = (ny + 0.54) / 1.06;
        const hr = Math.round(16 + grad * 12);
        const hg = Math.round(215 - grad * 45);
        const hb = Math.round(150 + grad * 45);
        setPixel(x, y, hr, hg, hb, 255);
      } else if (inWindow) {
        setPixel(x, y, 15, 23, 42, 255);
      }

      // Glowing radar ping dot top-right
      const pingD = Math.hypot(nx - 0.48, ny + 0.46);
      if (pingD < 0.14) {
        const pa = Math.round(Math.max(0, 1 - pingD / 0.14) * 255);
        setPixel(x, y, 52, 211, 153, pa);
      }
    }
  }

  return encodePng(size, size, rgba);
}

const outDir = path.resolve('extension/icons');
fs.mkdirSync(outDir, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  const png = renderIcon(size);
  fs.writeFileSync(path.join(outDir, `icon${size}.png`), png);
  console.log(`Generated icon${size}.png (${png.length} bytes)`);
}
