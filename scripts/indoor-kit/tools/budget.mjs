// Prints measured counts for the two hero layouts and what an 8192 x 8192 map would cost at the same density.
import { readFileSync } from "node:fs";
import { LAYOUTS } from "../layouts.js";
import { findChains, makeGrid } from "../world.js";

for (const name of ["flagship", "military"]) {
  const st = JSON.parse(
    JSON.parse(
      readFileSync(
        new URL(`../data/stats-${name}.json`, import.meta.url),
        "utf8",
      ),
    ),
  )[name];
  const g = makeGrid(LAYOUTS[name]);
  const n = [0, 0, 0, 0];
  for (const s of g.S) n[s]++;
  const cells = (k) => n[k] / 4,
    built = cells(1) + cells(2);
  const chains = findChains(g);
  let len = 0;
  for (const c of chains) for (const r of c.runs) len += r.len;
  const full = (8192 / 64) ** 2,
    k = full / built;
  console.log(
    name,
    JSON.stringify({
      features: st.features,
      featureTris: st.featureTris,
      groundTris: st.groundTris,
      floorCells: cells(2),
      massCells: cells(1),
      rockCells: cells(3),
      builtCells: built,
      boundaryElmos: Math.round(len),
      featuresPerBuiltCell: +(st.features / built).toFixed(2),
      trisPerFeature: Math.round(st.featureTris / st.features),
      map8192: {
        features: Math.round(st.features * k),
        tris: Math.round(st.featureTris * k),
      },
    }),
  );
  const top = Object.entries(st.byPiece)
    .sort((a, b) => b[1].n * b[1].tris - a[1].n * a[1].tris)
    .slice(0, 6)
    .map(([p, v]) => `${p} ${v.n}x${v.tris}`);
  console.log("  heaviest:", top.join(", "));
}
