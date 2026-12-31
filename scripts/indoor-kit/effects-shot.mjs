// Pictures and films of the moving energy. The server (node serve.mjs) must be running.
//
//   node effects-shot.mjs <query> <out.png>
//   node effects-shot.mjs <query> <out.mp4> [seconds]
//
// `query` is for effects.html, such as views=barrier,open. A film has 30 pictures a second and needs ffmpeg.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const [query, out, seconds = "5"] = process.argv.slice(2);
const q = new URLSearchParams(query);
const views = (q.get("views") || "barrier").split(",").length;
const across = Number(q.get("across") || views);
const width = Number(q.get("w") || 960) * across;
const height = Number(q.get("h") || 540) * Math.ceil(views / across);
const session = `indoor-effects-${process.pid}`;
const ab = (...args) =>
  execFileSync("agent-browser", ["--session", session, ...args], {
    encoding: "utf8",
    timeout: 240000,
    maxBuffer: 1 << 28,
  });
try {
  ab("set", "viewport", String(width), String(height));
  ab("open", `http://127.0.0.1:8772/effects.html?${query}`);
  ab(
    "wait",
    "--fn",
    "!!document.querySelector('#done, #failed')",
    "--timeout",
    "240000",
  );
  const said = `${ab("errors")}${ab("console")}`
    .split("\n")
    .filter((line) => /error|warn/i.test(line));
  if (said.length) console.log(said.slice(0, 12).join("\n").slice(0, 3000));
  if (ab("eval", "!!document.querySelector('#failed')").includes("true"))
    throw new Error("the page could not draw it");
  if (out.endsWith(".png")) ab("screenshot", resolve(out));
  else {
    const folder = mkdtempSync(join(tmpdir(), "indoor-effects-"));
    mkdirSync(folder, { recursive: true });
    const count = Number(seconds) * 30;
    for (let n = 0; n < count; n++) {
      // All canvases as one picture. A screenshot of each takes far longer.
      const text = ab(
        "eval",
        `(() => { window.drawAt(20 + ${n} / 30); const c = document.createElement("canvas"); c.width = ${width}; c.height = ${height}; const x = c.getContext("2d"); for (const v of document.querySelectorAll("#stage canvas")) x.drawImage(v, parseInt(v.style.left), parseInt(v.style.top), ${width / across}, ${height / Math.ceil(views / across)}); return c.toDataURL("image/jpeg", 0.95); })()`,
      );
      const at = text.indexOf("base64,") + 7;
      const picture = text.slice(at, text.lastIndexOf('"'));
      writeFileSync(
        join(folder, `${String(n).padStart(4, "0")}.jpg`),
        Buffer.from(picture, "base64"),
      );
    }
    execFileSync("ffmpeg", [
      ...["-y", "-loglevel", "error", "-framerate", "30"],
      ...["-i", join(folder, "%04d.jpg"), "-c:v", "libx264", "-crf", "16"],
      ...["-pix_fmt", "yuv420p", "-movflags", "+faststart", resolve(out)],
    ]);
    if (process.env.KEEP) console.log(folder);
    else rmSync(folder, { recursive: true });
  }
} finally {
  ab("close");
}
