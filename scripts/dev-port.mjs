// Gives each `tauri dev` run its own vite port, so a second run does not fail
// while another holds 1430, whether it is from this checkout or another one.

import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const DEFAULT_PORT = 1430;

// Both, because macOS lets one process hold a port on one of these while another
// binds it on the other, and `localhost` can mean either.
const LOOPBACK = ["127.0.0.1", "::1"];

function canBind(port, host) {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", (error) => {
      // A machine with no such address has nothing holding the port on it.
      resolve(["EADDRNOTAVAIL", "EAFNOSUPPORT"].includes(error.code));
    });
    server.listen(port, host, () => server.close(() => resolve(true)));
  });
}

export async function findFreePort(from) {
  for (let port = from; port <= 65535; port++) {
    const free = await Promise.all(LOOPBACK.map((host) => canBind(port, host)));
    if (free.every(Boolean)) return port;
  }
  throw new Error(`dev-port: no free port from ${from} up`);
}

/** Whether the caller's own `--config` is among the CLI's arguments. */
function hasOwnConfig(args) {
  const end = args.indexOf("--");
  return args
    .slice(0, end === -1 ? args.length : end)
    .some((arg) => arg.startsWith("-c") || /^--config(=|$)/.test(arg));
}

/**
 * Picks the port for a `dev` run. Returns the arguments to give the CLI and
 * sets `COILBOX_DEV_PORT` in `env`, which vite.config.ts reads. The arguments
 * go through a shell, hence the quotes around the file path.
 */
export async function withDevPort(
  args,
  env,
  pickPort = () => findFreePort(DEFAULT_PORT),
) {
  if (hasOwnConfig(args)) return args;
  const port = await pickPort();
  env.COILBOX_DEV_PORT = String(port);
  console.log(`dev-port: vite will use port ${port}`);
  if (port === DEFAULT_PORT) return args;

  const file = join(mkdtempSync(join(tmpdir(), "coilbox-dev-")), "tauri.json");
  writeFileSync(
    file,
    JSON.stringify({ build: { devUrl: `http://localhost:${port}` } }),
  );
  const [subcommand, ...rest] = args;
  return [subcommand, "--config", `"${file}"`, ...rest];
}
