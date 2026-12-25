// Runs the workspace's doctests, but only when a doc comment holds one.
// `cargo test --workspace --doc` compiles every library and runs rustdoc on it
// even when there is nothing to test. check.sh calls this. CI runs no doctests
// (see lint.yml).

import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const RUST_FENCE =
  /(^|[\s,{.])(rust|ignore|no_run|should_panic|compile_fail|test_harness|standalone|edition)/;
const LIST_ITEM = /^\s*([-*+]|\d+[.)])\s/;

/**
 * The line numbers in a Rust file where rustdoc could find a test. rustdoc
 * tests a fenced block with no language or a Rust one, and an indented block
 * after a blank line. A `#[doc = ...]` attribute can hold either, so any such
 * attribute counts.
 */
export function doctestLines(source) {
  const found = [];
  let fenced = false;
  let blank = true;
  let list = false;
  for (const [index, line] of source.split("\n").entries()) {
    const comment = /^\s*\/\/[/!] ?(.*)$/.exec(line);
    if (!comment) {
      if (/^\s*#!?\[(cfg_attr\(.*)?doc\s*=/.test(line)) found.push(index + 1);
      fenced = false;
      blank = true;
      list = false;
      continue;
    }
    const text = comment[1];
    const fence = /^\s*(?:`{3,}|~{3,})\s*(.*?)\s*$/.exec(text);
    if (fence) {
      if (!fenced && (fence[1] === "" || RUST_FENCE.test(fence[1])))
        found.push(index + 1);
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    if (LIST_ITEM.test(text)) list = true;
    else if (blank && /^\S/.test(text)) list = false;
    if (blank && !list && /^ {4,}\S/.test(text)) found.push(index + 1);
    blank = text.trim() === "";
  }
  return found;
}

function rustFiles(folder) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory())
      return entry.name === "target" ? [] : rustFiles(path);
    return entry.name.endsWith(".rs") ? [path] : [];
  });
}

if (import.meta.main) {
  const found = ["crates", "src-tauri"]
    .flatMap(rustFiles)
    .flatMap((path) =>
      doctestLines(readFileSync(path, "utf8")).map((line) => `${path}:${line}`),
    );
  if (found.length === 0) {
    console.log("No doc comment holds a doctest, so there is nothing to run.");
  } else {
    console.log(`Possible doctests at:\n${found.join("\n")}`);
    const run = spawnSync("cargo", ["test", "--workspace", "--doc"], {
      stdio: "inherit",
    });
    process.exit(run.status ?? 1);
  }
}
