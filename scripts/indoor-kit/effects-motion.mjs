// Prints how much each moving effect moves, as a player sees it. The server (node serve.mjs) must be running, and data/effects.json made.
//
//   node effects-motion.mjs
//
// It counts over the pixels of the effect alone. Over the whole picture everything looks still.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
// The name, the view, and the columns of the picture that count.
const EFFECTS = [
  ["barrier, 1,400 away", "views=barrier&dist=1400"],
  ["barrier, close", "views=low"],
  ["deck edge, 1,400 away", "views=edge&dist=1400"],
  ["plume, 1,700 away", "views=engines"],
  ["beam, 800 away", "views=core"],
  ["hologram, 1,400 away", "views=small&dist=1400", [0, 490]],
  ["steam, 1,400 away", "views=small&dist=1400", [490, 960]],
  ["hologram, 420 away", "views=small", [0, 500]],
  ["steam, 420 away", "views=small", [500, 960]],
];

const measure = async ([name, query, columns = [0, 960]], n) => {
  const session = `indoor-motion-${process.pid}-${n}`;
  const ab = async (...args) =>
    (
      await run("agent-browser", ["--session", session, ...args], {
        timeout: 240000,
      })
    ).stdout;
  try {
    await ab("set", "viewport", "960", "540");
    await ab("open", `http://127.0.0.1:8772/effects.html?${query}`);
    await ab(
      "wait",
      "--fn",
      "!!document.querySelector('#done, #failed')",
      "--timeout",
      "240000",
    );
    const said = await ab("eval", `JSON.stringify(window.motion(${columns}))`);
    const m = JSON.parse(JSON.parse(said));
    const [a, b, c, most] = [...Object.values(m.after), m.most].map(
      (v) => `${v.toFixed(1)}%`,
    );
    // The key "1" comes first in the object.
    return `${name.padEnd(24)} ${String(m.pixels).padStart(6)} pixels. Changed after 0.2 s ${b}, 0.4 s ${c}, 1 s ${a}, at most ${most}. Largest ${m.largest}, and ${m.step} within 0.2 s. Brightness ${m.mean.toFixed(1)}, from ${m.bright[0].toFixed(1)} to ${m.bright[1].toFixed(1)}`;
  } finally {
    await ab("close");
  }
};

const lines = [];
const jobs = [...EFFECTS.entries()];
const worker = async () => {
  for (let job = jobs.shift(); job; job = jobs.shift())
    lines[job[0]] = await measure(job[1], job[0]);
};
await Promise.all([worker(), worker(), worker()]);
console.log(lines.join("\n"));
