#!/usr/bin/env bun
/**
 * Fails when a crate in coilbox, on any of the three platforms, has no licence
 * text, or when `licences/byHand.json` names one that coilbox no longer uses.
 * CI runs it beside clippy, because it needs cargo and may download crates.
 * Everything else about the lists is in `licences.test.mjs`.
 */
import { Collector, cargoMetadata, PLATFORMS } from "./collect.mjs";

const collector = new Collector();
const entries = collector.crates(PLATFORMS.map(cargoMetadata));
const problems = [...collector.problems, ...collector.unused("crates")];
if (problems.length > 0) {
  console.error(`${problems.join("\n")}\nSee docs/developers/licences.md.`);
  process.exit(1);
}
console.log(
  `${entries.length} entries for Rust code, ${collector.texts.length} texts`,
);
