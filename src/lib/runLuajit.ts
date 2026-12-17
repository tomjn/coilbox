import { spawnSync } from "node:child_process";
import {
  closeSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Run `luajit` for a test, with `input` on its stdin, and return all it wrote.
 *
 * The output goes to files, not pipes. Before Bun 1.4, `spawnSync` can close a
 * pipe without reading the last of it, and still report status 0 (#6219,
 * https://github.com/oven-sh/bun/issues/46142).
 */
export function runLuajit(
  args: string[],
  input: string,
): { status: number; stdout: string; stderr: string } {
  const dir = mkdtempSync(join(tmpdir(), "coilbox-luajit-"));
  try {
    const outPath = join(dir, "stdout");
    const errPath = join(dir, "stderr");
    const out = openSync(outPath, "w");
    const err = openSync(errPath, "w");
    const run = spawnSync("luajit", args, {
      input,
      stdio: ["pipe", out, err],
    });
    closeSync(out);
    closeSync(err);
    if (run.error) throw run.error;
    if (run.status === null) {
      throw new Error(`luajit was stopped by ${run.signal}`);
    }
    return {
      status: run.status,
      stdout: readFileSync(outPath, "utf8"),
      stderr: readFileSync(errPath, "utf8"),
    };
  } finally {
    rmSync(dir, { recursive: true });
  }
}
