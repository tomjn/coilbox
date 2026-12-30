// Static server for the pictures, on 127.0.0.1:8772. /three/ is the repo's own three.js, and /src/lego/indoor/styles.json its own file. PUT /put/pieces.json and /put/resource-pieces.json save the measured pieces.
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, extname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const STYLES = "src/lego/indoor/styles.json";
const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".json": "application/json",
  ".png": "image/png",
};
createServer(async (req, res) => {
  let path = "..";
  try {
    path =
      posix
        .normalize(decodeURIComponent(new URL(req.url, "http://x").pathname))
        .replace(/^\/+/, "") || "render.html";
  } catch {
    // A malformed address is refused below.
  }
  if (path.includes("..")) {
    res.writeHead(400).end();
    return;
  }
  if (
    req.method === "PUT" &&
    ["put/pieces.json", "put/resource-pieces.json"].includes(path)
  ) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    await writeFile(join(here, path.slice(4)), Buffer.concat(chunks));
    res.writeHead(200).end("ok");
    return;
  }
  try {
    const body = await readFile(
      path.startsWith("three/")
        ? join(root, "node_modules", path)
        : join(path === STYLES ? root : here, path),
    );
    res
      .writeHead(200, {
        "content-type": types[extname(path)] || "application/octet-stream",
        "cache-control": "no-store",
      })
      .end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
}).listen(8772, "127.0.0.1");
