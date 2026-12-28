#!/usr/bin/env bun
/**
 * Copies the licence texts that no installed package holds into `licences/texts/`,
 * each from the address `licences/byHand.json` gives for it.
 *
 * `bun scripts/licences/fetch.mjs --dry-run` names the stored texts that no longer
 * match their source. Names after the options limit it to those texts.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { excerpt, REPO, readByHand, textFile, tidy } from "./collect.mjs";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const only = args.filter((arg) => !arg.startsWith("--"));

const texts = Object.entries(readByHand().texts).filter(
  ([id]) => only.length === 0 || only.includes(id),
);

async function copy([id, source]) {
  const response = await fetch(source.from);
  if (!response.ok) throw new Error(`${response.status} from ${source.from}`);
  let bytes = new Uint8Array(await response.arrayBuffer());
  if (source.member) bytes = unzipSync(bytes)[source.member];
  const text = `${tidy(excerpt(new TextDecoder().decode(bytes), source, id))}\n`;
  const path = join(REPO, textFile(id));
  if (existsSync(path) && readFileSync(path, "utf8") === text) return;
  console.log(`${dryRun ? "differs" : "wrote"} ${textFile(id)}`);
  if (!dryRun) writeFileSync(path, text);
}

// A few at a time, so that no one server gets all the requests at once.
async function worker() {
  for (let next = texts.shift(); next; next = texts.shift()) {
    try {
      await copy(next);
    } catch (error) {
      console.error(`${next[0]}: ${error.message}`);
      process.exitCode = 1;
    }
  }
}
await Promise.all(Array.from({ length: 8 }, worker));
