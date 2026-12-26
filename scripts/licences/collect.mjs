/**
 * Makes the lists for the "Open source licences" page (issue #7152).
 *
 * Crates come from `cargo metadata`, once for each platform coilbox ships on.
 * npm packages come from the caller, which is vite when it builds and every
 * production dependency when it does not. The rest is in `licences/byHand.json`.
 *
 * Nothing generated is committed. `list` throws when something in the app has no
 * licence entry, so a build cannot leave one out. `docs/developers/licences.md`
 * says what to do then.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = join(dirname(fileURLToPath(import.meta.url)), "../..");

/** The targets release.yml builds. */
export const PLATFORMS = [
  "aarch64-apple-darwin",
  "x86_64-pc-windows-msvc",
  "x86_64-unknown-linux-gnu",
];

/** The workspace crates that become a program in the bundle. */
const PROGRAM_CRATES = [
  "coilbox",
  "coilbox-unitsync-worker",
  "coilbox-relay-agent",
];

const LICENCE_FILE = /^((un)?licen[cs]es?|copying|notice|copyright)\b/i;
const SOURCE_FILE = /\.(rs|c|cc|cpp|h|hpp|js|ts|json|ya?ml|html)$/i;
/** Folders of a crate that never reach a build. */
const NOT_BUILT = /(^|\/)(tests?|examples?|benches|assets|\.github)\//;

export const readByHand = () =>
  JSON.parse(readFileSync(join(REPO, "licences/byHand.json"), "utf8"));

export const textFile = (id) => `licences/texts/${id}.txt`;

/** One form of a text, so that two copies which differ only in line endings are
 * stored once. */
export const tidy = (text) =>
  text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/^\n+/, "")
    .trimEnd();

/** The lines from the first that begins with `start` to the next that begins
 * with `end`. A text with neither is given back whole. */
export function excerpt(text, { start, end }, name) {
  if (start === undefined) return text;
  const lines = text.split(/\r?\n/);
  const from = lines.findIndex((line) => line.trim().startsWith(start));
  const to = lines.findIndex(
    (line, i) => i >= from && line.trim().startsWith(end),
  );
  if (from < 0 || to < 0) throw new Error(`${name}: licence lines not found`);
  return lines.slice(from, to + 1).join("\n");
}

const slashed = (path) => path.split(sep).join("/");

/** Licence files at the top of a package, or in a `LICENSES` folder there. */
function licenceFiles(dir) {
  return readdirSync(dir)
    .filter((name) => LICENCE_FILE.test(name) && !SOURCE_FILE.test(name))
    .sort()
    .flatMap((name) =>
      statSync(join(dir, name)).isDirectory()
        ? readdirSync(join(dir, name))
            .sort()
            .map((file) => `${name}/${file}`)
        : [name],
    );
}

/** Licence files deeper in a crate, for code it took in from elsewhere. */
function nestedLicenceFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.parentPath !== dir &&
        LICENCE_FILE.test(entry.name) &&
        !SOURCE_FILE.test(entry.name),
    )
    .map((entry) => slashed(relative(dir, join(entry.parentPath, entry.name))))
    .filter((path) => !NOT_BUILT.test(path) && !/^licenses\//i.test(path))
    .sort();
}

/** What `cargo metadata` says about one platform. */
export function cargoMetadata(platform) {
  const run = spawnSync(
    "cargo",
    [
      "metadata",
      "--format-version=1",
      "--locked",
      `--filter-platform=${platform}`,
    ],
    { cwd: REPO, encoding: "utf8", maxBuffer: 1024 ** 3 },
  );
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`cargo metadata: ${run.stderr}`);
  return JSON.parse(run.stdout);
}

/** The crates from other people that end up in coilbox's programs, and the ones
 * their build scripts use, by `name@version`. */
export function cratesIn(metadata) {
  const packages = new Map(metadata.packages.map((p) => [p.id, p]));
  const nodes = new Map(metadata.resolve.nodes.map((n) => [n.id, n]));
  const built = new Map();
  const buildOnly = new Map();
  const add = (to, crate) => to.set(`${crate.name}@${crate.version}`, crate);
  const seen = new Set();
  const queue = metadata.packages
    .filter((p) => !p.source && PROGRAM_CRATES.includes(p.name))
    .map((p) => p.id);
  while (queue.length > 0) {
    const id = queue.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    const crate = packages.get(id);
    if (crate.source) add(built, crate);
    for (const dep of nodes.get(id).deps) {
      if (dep.dep_kinds.some((k) => k.kind === null)) queue.push(dep.pkg);
      else if (dep.dep_kinds.some((k) => k.kind === "build"))
        add(buildOnly, packages.get(dep.pkg));
    }
  }
  return { built, buildOnly };
}

/** Every npm package that `dependencies` in package.json leads to, which is all
 * that vite could bundle. Types are left out, because they hold no code. */
export function npmDependencies(root = REPO) {
  const manifest = (dir) =>
    JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const find = (from, name) => {
    for (let dir = from; ; dir = dirname(dir)) {
      const found = join(dir, "node_modules", name);
      if (existsSync(join(found, "package.json"))) return found;
      if (dir === dirname(dir)) return undefined;
    }
  };
  const found = new Set();
  const queue = [[root, Object.keys(manifest(root).dependencies)]];
  while (queue.length > 0) {
    const [from, names] = queue.pop();
    for (const name of names) {
      const dir = name.startsWith("@types/") ? undefined : find(from, name);
      if (!dir || found.has(dir)) continue;
      found.add(dir);
      const { dependencies, peerDependencies, optionalDependencies } =
        manifest(dir);
      queue.push([
        dir,
        Object.keys({
          ...dependencies,
          ...peerDependencies,
          ...optionalDependencies,
        }),
      ]);
    }
  }
  return [...found];
}

/** The fields of an entry by hand that the page reads. The others are for the
 * checks. */
const shown = ({ id, name, version, licence, url, by, noticesAt }) => ({
  id,
  name,
  version,
  licence,
  url,
  by,
  noticesAt,
});

/** Collects entries, stores each text once and keeps a list of what is missing. */
export class Collector {
  texts = [];
  problems = [];
  #ids = new Map();
  #used = new Set();

  constructor(byHand = readByHand()) {
    this.byHand = byHand;
  }

  text(raw) {
    const text = tidy(raw);
    if (!this.#ids.has(text)) {
      this.#ids.set(text, this.texts.length);
      this.texts.push(text);
    }
    return this.#ids.get(text);
  }

  /** The text of an id in `texts`, or of a file in this repository. */
  stored(id) {
    const file = id.startsWith("repo:") ? id.slice(5) : textFile(id);
    return this.text(readFileSync(join(REPO, file), "utf8"));
  }

  /** Several files can hold the same text, and an entry shows it once. */
  #entry(fields, texts) {
    return { ...fields, texts: [...new Set(texts)] };
  }

  /** The entry of a package that brings its own text, or whose text is stored. */
  package(kind, { name, version, licence, url, dir }, nested = []) {
    const key = `${name}@${version}`;
    const files = [...licenceFiles(dir), ...nested];
    const texts = files.map((f) =>
      this.text(readFileSync(join(dir, f), "utf8")),
    );
    const rule = this.byHand.packages.find((p) => p[kind]?.includes(key));
    if (rule) {
      this.#used.add(`${kind}:${key}`);
      texts.push(...(rule.texts ?? []).map((id) => this.stored(id)));
    } else if (texts.length === 0) {
      this.problems.push(`${key} (${kind}) holds no licence text`);
    }
    if (!licence) this.problems.push(`${key} (${kind}) names no licence`);
    return this.#entry({ name, version, licence, url }, texts);
  }

  npm(dirs) {
    const entries = new Map();
    for (const dir of dirs) {
      const p = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
      const key = `${p.name}@${p.version}`;
      if (entries.has(key)) continue;
      entries.set(
        key,
        this.package("npm", {
          name: p.name,
          version: p.version,
          licence: p.license?.type ?? p.license,
          url: `https://www.npmjs.com/package/${p.name}/v/${p.version}`,
          dir,
        }),
      );
    }
    return [...entries.values()];
  }

  /** The crates, and the C and C++ code inside some of them. */
  crates(metadatas) {
    const built = new Map();
    const buildOnly = new Map();
    for (const metadata of metadatas) {
      const crates = cratesIn(metadata);
      for (const [key, crate] of crates.built) built.set(key, crate);
      for (const [key, crate] of crates.buildOnly) buildOnly.set(key, crate);
    }
    const dirOf = (crate) => dirname(crate.manifest_path);
    const inside = this.byHand.insideCrates;
    const pathOf = (file) => file.path ?? file;

    const entries = [...built.values()].map((crate) => {
      const listed = inside
        .filter((e) => e.crate === crate.name)
        .flatMap((e) => e.files.map(pathOf));
      const ignored = this.byHand.ignoreNested[crate.name] ?? [];
      const nested = nestedLicenceFiles(dirOf(crate)).filter(
        (path) =>
          !listed.includes(path) &&
          !ignored.some((folder) => path.startsWith(folder)),
      );
      return this.package(
        "crates",
        {
          name: crate.name,
          version: crate.version,
          licence: crate.license,
          url: `https://crates.io/crates/${crate.name}/${crate.version}`,
          dir: dirOf(crate),
        },
        nested,
      );
    });

    const all = [...buildOnly.values(), ...built.values()];
    for (const { crate: name, files, ...fields } of inside) {
      const crate = all.find((c) => c.name === name);
      if (!crate) {
        this.problems.push(`${fields.name}: coilbox no longer uses ${name}`);
        continue;
      }
      const texts = files.map((file) => {
        const raw = readFileSync(join(dirOf(crate), pathOf(file)), "utf8");
        return this.text(excerpt(raw, file, `${name} ${pathOf(file)}`));
      });
      entries.push(this.#entry({ ...fields, usedBy: name }, texts));
    }
    for (const { name, crate } of this.byHand.code) {
      if (crate && !built.has(crate))
        this.problems.push(`${name}: coilbox no longer uses ${crate}`);
    }
    return entries;
  }

  /** Entries that are wholly by hand, with the libraries inside a program after
   * the program itself. */
  listed(entries, usedBy) {
    return entries.flatMap((entry) => [
      this.#entry(
        { ...shown(entry), usedBy },
        entry.texts.map((id) => this.stored(id)),
      ),
      ...this.listed(entry.parts ?? [], entry.name),
    ]);
  }

  /** Rules for a package version that is gone, which would hide a new version
   * with a text of its own. */
  unused(kind) {
    return this.byHand.packages
      .flatMap((p) => p[kind] ?? [])
      .filter((key) => !this.#used.has(`${kind}:${key}`))
      .map((key) => `${key} (${kind}) is in licences/byHand.json but not used`);
  }
}

const byName = (a, b) =>
  a.name.localeCompare(b.name, "en", { sensitivity: "base" }) ||
  (a.version ?? "").localeCompare(b.version ?? "", "en", { numeric: true });

/** Files in a bundled `mapconv` folder that no entry claims. The folder is
 * downloaded, so only a build that has it can look. A text file is no program
 * or library, and installer-check.yml puts one there in place of them. */
export function unlistedMapconv(byHand, repo = REPO) {
  const dir = join(repo, "src-tauri/mapconv");
  if (!existsSync(dir)) return [];
  const claimed = byHand.programs
    .flatMap((p) => [p, ...(p.parts ?? [])])
    .flatMap((p) => p.files ?? []);
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !/^\.|\.txt$/.test(entry.name))
    .map((e) => slashed(relative(repo, join(e.parentPath, e.name))))
    .filter((path) => !claimed.includes(path))
    .map((path) => `${path} has no entry under programs`);
}

/** Everything the page shows. Throws when the app holds something unlisted. */
export function list(npmDirs) {
  const collector = new Collector();
  const { byHand } = collector;
  const own = collector.text(readFileSync(join(REPO, "LICENSE"), "utf8"));
  const code = [
    ...collector.crates(PLATFORMS.map(cargoMetadata)),
    ...collector.npm(npmDirs),
    ...collector.listed(byHand.code),
  ].sort(byName);
  const programs = collector.listed(byHand.programs);
  const assets = collector.listed(byHand.assets).sort(byName);
  const problems = [
    ...collector.problems,
    ...collector.unused("crates"),
    ...unlistedMapconv(byHand),
  ];
  if (problems.length > 0)
    throw new Error(
      `Licence entries are missing or out of date. See docs/developers/licences.md.\n${problems.join("\n")}`,
    );
  return { own, code, programs, assets, texts: collector.texts };
}
