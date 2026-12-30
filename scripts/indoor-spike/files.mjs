// Writes .s3o models and PNG files. Taken from scripts/town-models/townkit.ts, which needs the
// page's own code to load, and scripts/indoor-kit/tools/png.mjs.
import { crc32, deflateSync } from "node:zlib";
import * as THREE from "three";
import { writePNG } from "../indoor-kit/tools/png.mjs";

const PNG_LEVEL = 6;

/** A model with one piece, Y up, in elmos. The textures are names of files in the archive's
 *  unittextures/ folder. */
export function s3o(g, u, texture, texture2, scale) {
  const pos = g.getAttribute("position");
  const nor = g.getAttribute("normal");
  const count = pos.count;
  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  for (let i = 0; i < count; i++)
    box.expandByPoint(p.fromBufferAttribute(pos, i).multiplyScalar(scale));
  const mid = box.getCenter(new THREE.Vector3());
  let radius = 0;
  for (let i = 0; i < count; i++)
    radius = Math.max(
      radius,
      p.fromBufferAttribute(pos, i).multiplyScalar(scale).distanceTo(mid),
    );
  const name = Buffer.from("base\0");
  const tex1 = Buffer.from(`${texture}\0`);
  const tex2 = Buffer.from(`${texture2}\0`);
  const HEADER = 52;
  const PIECE = 52;
  const nameAt = HEADER + PIECE;
  const vertAt =
    nameAt + name.length + ((4 - ((nameAt + name.length) % 4)) % 4);
  const indexAt = vertAt + count * 32;
  const tex1At = indexAt + count * 4;
  const tex2At = tex1At + tex1.length;
  const buf = Buffer.alloc(tex2At + tex2.length);
  buf.write("Spring unit\0", 0, "latin1");
  buf.writeInt32LE(0, 12);
  buf.writeFloatLE(radius, 16);
  buf.writeFloatLE(box.max.y, 20);
  buf.writeFloatLE(mid.x, 24);
  buf.writeFloatLE(mid.y, 28);
  buf.writeFloatLE(mid.z, 32);
  buf.writeUInt32LE(HEADER, 36);
  buf.writeUInt32LE(0, 40);
  buf.writeUInt32LE(tex1At, 44);
  buf.writeUInt32LE(tex2At, 48);
  buf.writeUInt32LE(nameAt, HEADER);
  buf.writeUInt32LE(0, HEADER + 4);
  buf.writeUInt32LE(0, HEADER + 8);
  buf.writeUInt32LE(count, HEADER + 12);
  buf.writeUInt32LE(vertAt, HEADER + 16);
  buf.writeUInt32LE(0, HEADER + 20);
  buf.writeUInt32LE(0, HEADER + 24);
  buf.writeUInt32LE(count, HEADER + 28);
  buf.writeUInt32LE(indexAt, HEADER + 32);
  buf.writeUInt32LE(0, HEADER + 36);
  name.copy(buf, nameAt);
  for (let i = 0; i < count; i++) {
    const o = vertAt + i * 32;
    buf.writeFloatLE(pos.getX(i) * scale, o);
    buf.writeFloatLE(pos.getY(i) * scale, o + 4);
    buf.writeFloatLE(pos.getZ(i) * scale, o + 8);
    buf.writeFloatLE(nor.getX(i), o + 12);
    buf.writeFloatLE(nor.getY(i), o + 16);
    buf.writeFloatLE(nor.getZ(i), o + 20);
    buf.writeFloatLE(u.uv[i * 2] / u.w, o + 24);
    buf.writeFloatLE(u.uv[i * 2 + 1] / u.h, o + 28);
    buf.writeUInt32LE(i, indexAt + i * 4);
  }
  tex1.copy(buf, tex1At);
  tex2.copy(buf, tex2At);
  return { bytes: buf, box };
}

/** An 8 bit PNG, with `alpha` from the fourth channel or without. */
export function png(path, rgba, w, h, alpha = false) {
  if (alpha) return writePNG(path, w, h, rgba, 4);
  const rgb = new Uint8Array(w * h * 3);
  for (let k = 0; k < w * h; k++)
    for (let n = 0; n < 3; n++) rgb[k * 3 + n] = rgba[k * 4 + n];
  return writePNG(path, w, h, rgb, 3);
}

/** A 16 bit grey PNG. */
export function png16(gray, w, h) {
  const raw = Buffer.alloc((w * 2 + 1) * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      raw.writeUInt16BE(gray[y * w + x], y * (w * 2 + 1) + 1 + x * 2);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 16;
  ihdr[9] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: PNG_LEVEL })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
