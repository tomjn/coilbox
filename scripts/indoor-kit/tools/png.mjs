// Minimal PNG writer. channels is 1, 3 or 4, data is a Uint8Array of w*h*channels.

import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const crcTable = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++)
    c = crcTable[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length, 0);
  b.write(type, 4, "ascii");
  data.copy(b, 8);
  b.writeUInt32BE(crc(b.subarray(4, 8 + data.length)), 8 + data.length);
  return b;
}
export function writePNG(path, w, h, data, channels = 3) {
  const stride = w * channels,
    raw = Buffer.alloc((stride + 1) * h);
  for (let j = 0; j < h; j++) {
    const o = j * (stride + 1),
      s = j * stride;
    raw[o] = 1; // Sub filter
    for (let i = 0; i < stride; i++)
      raw[o + 1 + i] =
        (data[s + i] - (i >= channels ? data[s + i - channels] : 0)) & 255;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = channels === 1 ? 0 : channels === 3 ? 2 : 6;
  writeFileSync(
    path,
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", ihdr),
      chunk("IDAT", deflateSync(raw, { level: 6 })),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}
