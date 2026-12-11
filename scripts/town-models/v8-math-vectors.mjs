/**
 * Records what Node's Math.sin, cos, atan2, exp, ** and hypot answer, for the
 * ignored test `v8math::tests::matches_v8` in crates/coilbox-town-bake, which
 * checks the Rust ports give the same bits. Run it with the Node the bake runs
 * under, then give the test the file:
 *
 *   node v8-math-vectors.mjs "$TMPDIR/v8-math-vectors.bin"
 *   COILBOX_MATH_VECTORS="$TMPDIR/v8-math-vectors.bin" cargo test -p coilbox-town-bake matches_v8 -- --ignored
 *
 * Each record is five doubles: the function (0 sin, 1 cos, 2 atan2, 3 exp,
 * 4 pow to 1/2.4, 5 hypot of two, 6 hypot of three), up to three arguments
 * and the answer. The arguments are the kinds the bake passes: the hash
 * functions' sums, unit vector parts, rain streak lengths and colour values.
 */
import { writeFileSync } from "node:fs";

const out = process.argv[2];
if (!out) throw new Error("give the file to write");

let seed = 12345;
const random = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const records = [];
const add = (fn, a, b, c, answer) => records.push(fn, a, b, c, answer);
for (let i = 0; i < 40000; i++) {
  const x = Math.floor((random() - 0.5) * 6000);
  const y = Math.floor((random() - 0.5) * 6000);
  const z = Math.floor((random() - 0.5) * 6000);
  const hash = x * 127.1 + y * 311.7 + z * 74.7;
  add(0, hash, 0, 0, Math.sin(hash));
  add(1, hash, 0, 0, Math.cos(hash));
  const wide = (random() - 0.5) * 1e7;
  add(0, wide, 0, 0, Math.sin(wide));
  add(1, wide, 0, 0, Math.cos(wide));
  const small = (random() - 0.5) * 20;
  add(0, small, 0, 0, Math.sin(small));
  const angle = random() * 2 * Math.PI;
  const nx = Math.cos(angle) * (0.5 + random() * 0.5);
  const nz = Math.sin(angle) * (0.5 + random() * 0.5);
  add(2, nz, nx, 0, Math.atan2(nz, nx));
  const streak = -random() * 20;
  add(3, streak, 0, 0, Math.exp(streak));
  const colour = random();
  add(4, colour, 0, 0, colour ** (1 / 2.4));
  const [h1, h2, h3] = [0, 0, 0].map(() => (random() - 0.5) * 2);
  add(5, h1, h2, 0, Math.hypot(h1, h2));
  add(6, h1, h2, h3, Math.hypot(h1, h2, h3));
}
for (const a of [0, -0, 1, -1, 0.5, -0.5])
  for (const b of [0, -0, 1, -1]) add(2, a, b, 0, Math.atan2(a, b));
add(3, 0, 0, 0, Math.exp(0));
writeFileSync(out, Buffer.from(new Float64Array(records).buffer));
console.log(`${records.length / 5} records`);
