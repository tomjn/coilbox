#!/usr/bin/env bun
/**
 * Generate the lists of mapinfo.lua keys the engine reads, for the Compile
 * page's Other settings section (issue #6091), and warns about, for the map
 * page's compatibility report (issue #4565).
 *
 * The engine reads mapinfo.lua in rts/Map/MapInfo.cpp, and a key it no longer
 * wants is one it checks for with `KeyExists` and then logs a warning or a
 * deprecation about. This reads that file from the RecoilEngine checkout at the
 * tag in scripts/recoil-compat-version.txt and writes every such key to
 * src/data/engineMapInfoKeys.json.
 *
 * Every `LuaTable` variable the file declares is resolved to the mapinfo
 * section it reads, so `atmoTable.KeyExists("skyDir")` becomes
 * `atmosphere.skyDir`. A warning this script cannot tie to a key, or a key read
 * through a table it cannot resolve, throws: either means the parser moved and
 * a key could be missing from the list.
 *
 * A read whose key is not a string literal throws too, unless it is one of the
 * numbered or list reads named in `UNNAMED`. The sound filter keys are read by
 * name from a table in EFXPresets.cpp, so they are taken from there.
 *
 * Only `git show` reads the checkout. It is never checked out or fetched.
 *
 * Run: bun run mapinfo:keys
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE = "rts/Map/MapInfo.cpp";
const SOUND_SOURCE = "rts/System/Sound/OpenAL/EFXPresets.cpp";

const TYPES = {
  String: "text",
  Float: "number",
  Int: "number",
  Bool: "bool",
  Float3: "float3",
  Float4: "float4",
};

/** Reads with no literal key, as `table.Getter(argument`. */
const UNNAMED = new Set([
  // The `resources` textures, added below from the array the loop reads.
  "mapResTable.String(pair.second",
  // The default water caustics, a list of texture names.
  "caustics.String(i",
  // `splatDetailNormalTex` entries, added below as numbered keys.
  "table.String(key",
  // `.smf` tile files, which the compile names.
  "smfTable.String(key",
  // The sound filter, read by name from `SOUND_SOURCE`.
  "filterTable.Float(name",
  "filterTable.Float3(name",
  "filterTable.Bool(name",
]);

/** The splat distribution has a channel for each of this many normal textures. */
const SPLAT_CHANNELS = 4;

const here = dirname(fileURLToPath(import.meta.url));
const TAG = readFileSync(
  join(here, "recoil-compat-version.txt"),
  "utf8",
).trim();
const ENGINE =
  process.env.RECOIL_ENGINE_DIR ?? join(homedir(), "dev", "RecoilEngine");

function show(path) {
  const res = spawnSync("git", ["-C", ENGINE, "show", `${TAG}:${path}`], {
    maxBuffer: 1 << 26,
  });
  if (res.status !== 0)
    throw new Error(`git show ${TAG}:${path}: ${res.stderr.toString()}`);
  return res.stdout.toString();
}

/** Replace comments with spaces, keeping string literals intact. */
function blankComments(src) {
  return src.replace(
    /("(?:[^"\\\n]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    (match, literal) => literal ?? match.replace(/[^\n]/g, " "),
  );
}

/**
 * The mapinfo section each `LuaTable` variable reads, from its declaration.
 * `null` marks a table that is not mapinfo.lua at all, such as the game's
 * gamedata/resources.lua.
 */
function tableSections(code) {
  const sections = new Map();
  for (const m of code.matchAll(/\bLuaTable&?\s+(\w+)\s*=\s*([^;]+);/g)) {
    const [, name, rhs] = m;
    const base = /^\(?\s*(\w+)/.exec(rhs)?.[1];
    let section;
    if (base === "mapInfoParser") section = "";
    else if (base === "resTableRoot" || base === "resParser") section = null;
    else if (sections.has(base)) section = sections.get(base);
    else throw new Error(`${SOURCE}: table ${name} reads from unknown ${base}`);
    for (const step of rhs.matchAll(/SubTable\(\s*(?:"([^"]*)"|[^)]*)\s*\)/g)) {
      if (section === null) break;
      const key = step[1] ?? "*";
      section = section === "" ? key : `${section}.${key}`;
    }
    sections.set(name, section);
  }
  return sections;
}

const code = blankComments(show(SOURCE));
const sections = tableSections(code);
if (sections.get("atmoTable") !== "atmosphere")
  throw new Error(`${SOURCE}: atmoTable no longer reads atmosphere`);

const warned = [];
const tied = new Set();
const guarded =
  /if\s*\(\s*(\w+)\s*(?:\.|->)\s*KeyExists\s*\(\s*"([^"]+)"\s*\)\s*\)\s*\{([^}]*)\}/g;
for (const m of code.matchAll(guarded)) {
  const [, table, key, body] = m;
  const log =
    /LOG_L\s*\(\s*L_(DEPRECATED|WARNING)\s*,\s*"((?:[^"\\]|\\.)*)"/.exec(body);
  if (!log) continue;
  if (!sections.has(table))
    throw new Error(`${SOURCE}: warning on ${key} reads unknown ${table}`);
  const section = sections.get(table);
  if (section === null) continue;
  tied.add(m.index + m[0].indexOf(log[0]));
  warned.push({
    key: section === "" ? key : `${section}.${key}`,
    level: log[1].toLowerCase(),
    message: log[2].replace(/^\[[^\]]*\]\s*/, ""),
  });
}

for (const m of code.matchAll(/LOG_L\s*\(\s*L_(DEPRECATED|WARNING)\b/g)) {
  if (!tied.has(m.index))
    throw new Error(
      `${SOURCE}: a ${m[1]} log at offset ${m.index} is not tied to a key`,
    );
}
if (warned.length === 0)
  throw new Error(`${SOURCE}: no warned keys found, the parse is wrong`);

/** The literal default in a getter's second argument, or `undefined`. */
function literal(type, src) {
  if (src === undefined) return undefined;
  const num = (s) =>
    /^-?(\d+\.?\d*|\.\d+)f?$/.test(s) ? Number(s.replace(/f$/, "")) : undefined;
  if (type === "text") return /^"([^"\\]*)"$/.exec(src)?.[1];
  if (type === "number") return num(src);
  if (type === "bool")
    return src === "true" ? true : src === "false" ? false : undefined;
  const list = /^float[34]\s*\(([^()]*)\)$/.exec(src)?.[1];
  const parts = list?.split(",").map((s) => num(s.trim()));
  return parts?.length === Number(type.slice(-1)) &&
    parts.every((v) => v !== undefined)
    ? parts
    : undefined;
}

/** `name` under the section `table` reads, or `null` for another file. */
function pathIn(table, name) {
  const section =
    table === "mapInfoParser.GetRoot()" ? "" : sections.get(table);
  if (section === undefined)
    throw new Error(`${SOURCE}: ${name} is read from unknown ${table}`);
  if (section === null) return null;
  return section === "" ? name : `${section}.${name}`;
}

const keys = new Map();
function addKey(key, type, fallback) {
  if (keys.has(key)) return;
  keys.set(key, {
    key,
    type,
    ...(fallback === undefined ? {} : { default: fallback }),
  });
}

const GETTER = "Get(String|Float3|Float4|Float|Int|Bool)\\s*\\(";
const reads = new RegExp(
  `(mapInfoParser\\.GetRoot\\(\\)|\\b\\w+)\\s*(?:\\.|->)\\s*${GETTER}`,
  "g",
);
let matched = 0;
for (const m of code.matchAll(reads)) {
  const [call, table, getter] = m;
  matched++;
  // The arguments run to the bracket that closes the call.
  const args = [""];
  for (let i = m.index + call.length, depth = 0; ; i++) {
    const c = code[i];
    if (c === ")" && depth === 0) break;
    if (c === "(" || c === "{") depth++;
    if (c === ")" || c === "}") depth--;
    if (c === "," && depth === 0) args.push("");
    else args[args.length - 1] += c;
  }
  const [arg, rest] = args.map((a) => a.trim());
  const name = /^"([^"]+)"$/.exec(arg)?.[1];
  if (name === undefined) {
    if (UNNAMED.has(`${table}.${getter}(${arg}`)) continue;
    // `resTable`'s own lists are not mapinfo.lua.
    if (sections.get(table) === null) continue;
    throw new Error(`${SOURCE}: ${table}.Get${getter}(${arg}) has no name`);
  }
  const key = pathIn(table, name);
  if (key !== null) addKey(key, TYPES[getter], literal(TYPES[getter], rest));
}
const getters = code.match(new RegExp(`(\\.|->)\\s*${GETTER}`, "g"));
if (getters.length !== matched)
  throw new Error(
    `${SOURCE}: ${getters.length} reads but ${matched} were parsed`,
  );

if (sections.get("mapResTable") !== "resources")
  throw new Error(`${SOURCE}: mapResTable no longer reads resources`);
const textures = [...code.matchAll(/\{\s*&smf\.\w+\s*,\s*"(\w+)"\s*\}/g)];
if (textures.length === 0)
  throw new Error(`${SOURCE}: the resources texture array was not found`);
for (const [, name] of textures) addKey(`resources.${name}`, "text");

if (sections.get("sdnTexTable") !== "resources.splatDetailNormalTex")
  throw new Error(`${SOURCE}: sdnTexTable no longer reads the splat normals`);
for (let i = 1; i <= SPLAT_CHANNELS; i++)
  addKey(`resources.splatDetailNormalTex${i}`, "text");

if (!/filterTable\.GetType\(name\)/.test(code))
  throw new Error(`${SOURCE}: the sound filter is no longer read by name`);
const filters = [
  ...show(SOUND_SOURCE).matchAll(/alFilterParamToName\[\w+\]\s*=\s*"(\w+)"/g),
];
if (filters.length === 0)
  throw new Error(`${SOUND_SOURCE}: no sound filter names found`);
for (const [, name] of filters) addKey(`sound.passfilter.${name}`, "number");

warned.sort((a, b) => a.key.localeCompare(b.key));
const out = {
  generatedBy: "scripts/build-engine-mapinfo-keys.mjs",
  engine: TAG,
  source: SOURCE,
  keys: [...keys.values()].sort((a, b) => a.key.localeCompare(b.key)),
  warned,
};
writeFileSync(
  join(here, "..", "src", "data", "engineMapInfoKeys.json"),
  `${JSON.stringify(out, null, 2)}\n`,
);
console.log(
  `wrote ${keys.size} mapinfo keys, ${warned.length} warned, from ${TAG}`,
);
