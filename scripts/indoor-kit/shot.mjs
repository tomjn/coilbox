// usage: node shot.mjs <query> <out.png> [width height [stats.json]]. Paths are from this folder. The server (node serve.mjs) must be running.
// It leaves the browser open for the next picture. final.mjs closes it, or run: agent-browser --session indoor-kit close
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const [query, out, w = "1920", h = "1080"] = process.argv.slice(2);
const ab = (...a) =>
  execFileSync("agent-browser", ["--session", "indoor-kit", ...a], {
    encoding: "utf8",
    timeout: 240000,
  });
ab("set", "viewport", w, h);
ab("open", `http://127.0.0.1:8772/render.html?${query}`);
ab(
  "wait",
  "--fn",
  "!!document.querySelector('#done, #failed')",
  "--timeout",
  "240000",
);
const errs = ab("errors");
if (errs.trim()) console.log("errors:", errs.slice(0, 1500));
const con = ab("console");
const bad = con
  .split("\n")
  .filter((l) => /error|warn/i.test(l))
  .slice(0, 12)
  .join("\n");
if (bad) console.log(bad.slice(0, 1800));
if (ab("eval", "!!document.querySelector('#failed')").includes("true"))
  throw new Error(`the page could not draw ${query}`);
mkdirSync(dirname(join(here, out)), { recursive: true });
ab("screenshot", join(here, out));
if (process.argv[6]) {
  writeFileSync(
    join(here, process.argv[6]),
    ab("eval", "document.getElementById('stats').textContent"),
  );
}
