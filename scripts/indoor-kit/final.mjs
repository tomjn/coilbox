// Renders the pictures into out/. usage: node final.mjs [name ...]. The server (node serve.mjs) must be running.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const shot = fileURLToPath(new URL("shot.mjs", import.meta.url));

const SHOTS = [
  ["01-flagship", "shot=flagship", 1920, 1080, "data/stats-flagship.json"],
  ["02-military", "shot=military", 1920, 1080, "data/stats-military.json"],
  ["03-research", "shot=research", 1920, 1080],
  ["04-dim", "shot=dim", 1920, 1080],
  ["05-play-military", "shot=play-military", 1920, 1080],
  ["06-play-flagship", "shot=play-flagship", 1920, 1080],
  ["07-closeup", "shot=closeup", 1920, 1080],
  ["08-floors", "shot=floors", 1920, 1080],
  ["09-kit", "shot=kit", 2560, 1700, "data/stats-kit.json"],
  ["10-sheet", "shot=sheet", 1920, 1250],
  ["11-engine", "shot=engine", 1920, 1080],
  ["12-mining-hall", "shot=mining-hall", 1920, 1080],
  ["13-mining-hall-far", "shot=mining-hall-far", 1920, 1080],
  ["14-resource-sizes", "shot=resource-sizes", 1920, 1080],
  ["15-resource-upgrade", "shot=resource-upgrade", 1920, 1080],
  ["16-resource-styles", "shot=resource-styles", 1920, 1080],
  ["17-resource-amounts", "shot=resource-amounts", 1920, 1080],
  ["18-resource-pieces", "shot=resource-pieces", 460, 400],
  ["19-piece-styles", "shot=piece-styles", 1920, 1600],
  [
    "20-levels-play-military",
    "shot=levels&view=play&style=military",
    1920,
    1080,
  ],
  ["21-levels-low-military", "shot=levels&view=low&style=military", 1920, 1080],
  ["22-levels-far-military", "shot=levels&view=far&style=military", 1920, 1080],
  [
    "23-levels-play-flagship",
    "shot=levels&view=play&style=flagship",
    1920,
    1080,
  ],
  ["24-levels-low-flagship", "shot=levels&view=low&style=flagship", 1920, 1080],
  ["25-levels-far-flagship", "shot=levels&view=far&style=flagship", 1920, 1080],
];
const want = process.argv.slice(2);
try {
  for (const [name, query, w, h, stats] of SHOTS) {
    if (want.length && !want.some((x) => name.includes(x))) continue;
    const out = execFileSync(
      "node",
      [
        shot,
        query,
        `out/${name}.png`,
        String(w),
        String(h),
        ...(stats ? [stats] : []),
      ],
      { encoding: "utf8" },
    );
    console.log(
      name,
      out
        .split("\n")
        .filter((l) => !/CVE|PCFSoft|launched/.test(l))
        .join(" ")
        .slice(0, 400),
    );
  }
} finally {
  execFileSync("agent-browser", ["--session", "indoor-kit", "close"]);
}
