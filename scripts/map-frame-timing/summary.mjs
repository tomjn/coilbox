#!/usr/bin/env node
// Prints the best frame time of every map and pose from run.mjs's .jsonl
// files, one column a file, with the headroom under 60 frames a second (16.7
// ms) and the range of the 1 minute load average at the start of the runs
// behind each cell. run.mjs refuses to start a run at or above 6. For --effects
// runs, the same without the effects and what the effects add.
//
//   node scripts/map-frame-timing/summary.mjs old.jsonl new.jsonl new-perf.jsonl
import { readFileSync } from "node:fs";
import { basename } from "node:path";

const BUDGET_MS = 1000 / 60;
const POSES = ["far", "close", "tilt"];
// A --towns run's views, and the towns' share of each.
const TOWN_POSES = ["centre", "capital"].flatMap((over) =>
  POSES.map((p) => `${p}@${over}`),
);
const files = process.argv.slice(2);
if (files.length === 0) throw new Error("give one or more .jsonl files");

const rows = files.map((f) =>
  readFileSync(f, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l)),
);
const maps = [...new Set(rows.flat().map((r) => r.map))];
const names = files.map((f) => basename(f, ".jsonl"));

const effectRuns = rows.flat().some((r) => r.info.effects);

const cell = (rs, map, pose) => {
  const mine = rs.filter((r) => r.map === map && r.frames[pose]);
  if (mine.length === 0) return undefined;
  const loads = mine.map((r) => r.loadBefore);
  return {
    ms: Math.min(...mine.map((r) => r.frames[pose].best)),
    without: Math.min(...mine.map((r) => r.frames[pose].hiddenBest ?? 0)),
    // Absent where no effect is drawn, and from older runs.
    only: Math.min(...mine.map((r) => r.frames[pose].onlyEffectsMs ?? NaN)),
    runs: mine.length,
    lo: Math.min(...loads),
    hi: Math.max(...loads),
  };
};

// The towns' share is the best whole frame less the best with them hidden.
const townCell = (rs, map, pose) => {
  const mine = rs.filter((r) => r.map === map && r.frames[pose]);
  if (mine.length === 0) return undefined;
  return (
    Math.min(...mine.map((r) => r.frames[pose].best)) -
    Math.min(...mine.map((r) => r.frames[pose].hiddenBest))
  );
};
if (effectRuns) {
  console.log(
    names
      .map(
        (n) =>
          `${n}: view | without effects ms | with ms | effects ms | only effects moving ms`,
      )
      .join(" | "),
  );
  for (const map of maps) {
    for (const pose of POSES) {
      const cells = rows.map((rs) => cell(rs, map, pose));
      if (!cells.some(Boolean)) continue;
      const line = cells.map((c) =>
        c
          ? `${c.without.toFixed(2)} | ${c.ms.toFixed(2)} | ${(c.ms - c.without).toFixed(2)} | ${Number.isNaN(c.only) ? "-" : c.only.toFixed(2)}`
          : "- | - | - | -",
      );
      console.log(`${map} ${pose} | ${line.join(" | ")}`);
    }
  }
  console.log("");
}
const townRuns = rows.some((rs) => rs.some((r) => r.frames[TOWN_POSES[0]]));
if (townRuns) {
  console.log(`towns' share | ${names.map((n) => `${n} ms`).join(" | ")}`);
  for (const map of maps) {
    for (const pose of TOWN_POSES) {
      const cells = rows.map((rs) => townCell(rs, map, pose));
      console.log(
        `${map} ${pose} | ${cells.map((c) => (c === undefined ? "-" : c.toFixed(2))).join(" | ")}`,
      );
    }
  }
  console.log("");
}
console.log(
  `view | ${names.map((n) => `${n} ms`).join(" | ")} | headroom to ${BUDGET_MS.toFixed(1)} ms (${names.at(-1)}) | load`,
);
for (const map of maps) {
  // A plain run has the three views and a --towns run the six, so print
  // whichever any file holds for this map.
  for (const pose of [...POSES, ...TOWN_POSES]) {
    const cells = rows.map((rs) => cell(rs, map, pose));
    if (!cells.some(Boolean)) continue;
    const last = cells.at(-1);
    const lo = Math.min(...cells.filter(Boolean).map((c) => c.lo));
    const hi = Math.max(...cells.filter(Boolean).map((c) => c.hi));
    console.log(
      `${map} ${pose} | ${cells.map((c) => (c ? `${c.ms.toFixed(2)} (${c.runs} runs)` : "-")).join(" | ")} | ${last ? (BUDGET_MS - last.ms).toFixed(2) : "-"} | ${lo.toFixed(2)} to ${hi.toFixed(2)}`,
    );
  }
}
