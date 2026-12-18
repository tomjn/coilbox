// Wrapper around the `tauri` CLI so `bun tauri dev` always opens the MCP
// socket without anyone having to remember a flag, while `tauri build` and
// every other subcommand stay untouched.
//
// `tauri.conf.json`'s `build.features` cannot draw this line because it
// applies to `tauri build` as well as `tauri dev`. The `tauri` script in
// package.json used to point at the bare `tauri` binary, which cannot see
// which subcommand is running either. This script can, because it receives
// argv before the CLI does.
//
// Forwards argv to the real `tauri` binary (resolved from node_modules/.bin via
// PATH). On `dev` it also inserts `--features mcp` right after the subcommand,
// so it lands as a CLI option ahead of any `--` the caller adds rather than
// being swallowed as a runner or app argument, builds the sidecars, and picks a
// free vite port (see dev-port.mjs).

import { spawnSync } from "node:child_process";
import { withDevPort } from "./dev-port.mjs";

let args = process.argv.slice(2);
const dash = args.indexOf("--");
const asksForHelp = args
  .slice(0, dash === -1 ? args.length : dash)
  .some((arg) => ["-h", "--help", "-V", "--version"].includes(arg));
if (args[0] === "dev" && !asksForHelp) {
  args.splice(1, 0, "--features", "mcp");
  // Here rather than in `beforeDevCommand`, so that the build does not sit
  // between picking a port and vite binding it.
  const sidecars = spawnSync("bun", ["run", "sidecar:all"], {
    stdio: "inherit",
  });
  if (sidecars.error) throw sidecars.error;
  if (sidecars.status !== 0) process.exit(sidecars.status ?? 1);
  args = await withDevPort(args, process.env);
}

const result = spawnSync("tauri", args, { stdio: "inherit", shell: true });
if (result.error) {
  throw result.error;
}
process.exit(result.status ?? 1);
