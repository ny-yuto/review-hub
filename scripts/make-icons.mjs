// PWA のアイコン（PNG）を依存なしで描く。使い方: node scripts/make-icons.mjs web/public
// apple-touch-icon.png を変えたら、web/index.html に埋め込んだ data: URL も差し替えること。

import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const crcTable = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc = (buf) => {
  let c = -1;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc(body));
  return Buffer.concat([len, body, sum]);
};

const sdRoundRect = (x, y, cx, cy, hw, hh, r) => {
  const qx = Math.abs(x - cx) - hw + r,
    qy = Math.abs(y - cy) - hh + r;
  return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - r;
};
const sdSegment = (x, y, ax, ay, bx, by) => {
  const px = x - ax,
    py = y - ay,
    dx = bx - ax,
    dy = by - ay;
  const h = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - dx * h, py - dy * h);
};
const rot = (x, y, deg) => {
  const a = (deg * Math.PI) / 180,
    c = Math.cos(a),
    s = Math.sin(a);
  const dx = x - 0.5,
    dy = y - 0.5;
  return [0.5 + dx * c + dy * s, 0.5 - dx * s + dy * c];
};

const BG = [17, 24, 39],
  BACK = [75, 85, 99],
  CARD = [249, 250, 251],
  CHECK = [22, 163, 74];

function sample(u, v) {
  let color = BG;
  const [bx, by] = rot(u, v, -9);
  if (sdRoundRect(bx, by, 0.47, 0.5, 0.2, 0.27, 0.05) < 0) color = BACK;
  const [fx, fy] = rot(u, v, 5);
  if (sdRoundRect(fx, fy, 0.53, 0.5, 0.2, 0.27, 0.05) < 0) {
    color = CARD;
    const d = Math.min(
      sdSegment(fx, fy, 0.44, 0.51, 0.5, 0.58),
      sdSegment(fx, fy, 0.5, 0.58, 0.63, 0.42),
    );
    if (d < 0.032) color = CHECK;
  }
  return color;
}

function render(size) {
  const SS = 4,
    raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const acc = [0, 0, 0];
      for (let sy = 0; sy < SS; sy++)
        for (let sx = 0; sx < SS; sx++) {
          const c = sample((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size);
          acc[0] += c[0];
          acc[1] += c[1];
          acc[2] += c[2];
        }
      const o = y * (size * 3 + 1) + 1 + x * 3;
      raw[o] = acc[0] / (SS * SS);
      raw[o + 1] = acc[1] / (SS * SS);
      raw[o + 2] = acc[2] / (SS * SS);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const out = process.argv[2];
for (const [name, size] of [
  ["icon-192.png", 192],
  ["icon-512.png", 512],
  ["apple-touch-icon.png", 180],
]) {
  const png = render(size);
  writeFileSync(`${out}/${name}`, png);
  console.log(name, png.length);
}
