/**
 * The package's README pages: a catalogue of every model in the top README,
 * a page per folder and per model, and an index for recoil/. Kept out of
 * bake.test.ts, whose source is part of every bake's cache key, so changing a
 * page never rebakes a model.
 */
import { readFileSync, writeFileSync } from "node:fs";
import type { Shared } from "./package-layout";

/** The package README's title, which every page links back to. */
export const TOP = "Coilbox conquest town models";

/** Each folder's line in its README. */
const FOLDERS: Record<string, string> = {
  "open-town":
    "Buildings from the open towns on temperate, desert and ice planets.",
  "open-town-fillers":
    "Lot fillers from the open towns: parks, courts, car parks and squares.",
  outpost:
    "Structures from the sealed outposts on red, moon, volcanic and acid planets.",
  "street-furniture":
    "Street furniture from the Persepolis map: rows of bollards and railings, a utility cabinet, a mailbox and a bus shelter in a bollard row, a kiosk, a street lamp, a traffic signal and a tree.",
};
/** How wide a README shows preview pictures in its grid. */
const PREVIEW_SHOWN = 200;
const COLUMNS = 4;
/** A markdown table of `cells`, COLUMNS to a row, under an empty header row. */
function grid(cells: string[]): string {
  const rows = [`|${" |".repeat(COLUMNS)}`, `|${"---|".repeat(COLUMNS)}`];
  for (let i = 0; i < cells.length; i += COLUMNS) {
    const row = cells.slice(i, i + COLUMNS);
    while (row.length < COLUMNS) row.push(" ");
    rows.push(`| ${row.join(" | ")} |`);
  }
  return `${rows.join("\n")}\n`;
}

/** A model as the pages list it. */
export interface Listed {
  folder: string;
  name: string;
  /** Its colourways, the first being the one the catalogue shows. */
  ids: string[];
}
const colourways = (n: number) =>
  `${n} ${n === 1 ? "colourway" : "colourways"}`;
/** The line at the top of a page that links back up to the pages above it. */
function breadcrumbs(...links: [string, string][]): string {
  return links
    .map(([text, to]) => (to ? `[${text}](${to})` : text))
    .join(" / ");
}

/** A model's cell in a grid of models, linking to its page under `path`. */
function modelCell(m: Listed, path: string, baked: boolean): string {
  const picture = baked
    ? `[<img src="${path}previews/${m.ids[0]}.png" width="${PREVIEW_SHOWN}" alt="${m.name}">](${path})<br>`
    : "";
  return `${picture}[\`${m.name}\`](${path}), ${colourways(m.ids.length)}`;
}

/** A model's size, as "x by z unit, y unit tall" at one scale. */
export type Size = (scale: number, unit: string) => string;

/**
 * A model's page: every colourway, with links to its files here and in
 * recoil/. `shared` names each baked colourway's shared textures, and a bake
 * without textures has none.
 */
export function modelReadme(
  m: Listed,
  size: Size,
  scales: { mm: number; elmos: number },
  shared: Record<string, Shared>,
): string {
  const baked = m.ids.some((id) => shared[id]);
  const files = [
    `[STL](${m.name}.stl)`,
    ...(baked ? [`[ambient occlusion map](${m.name}_ao.png)`] : []),
  ];
  const units = "../../recoil/unittextures/";
  const cell = (id: string) => {
    const name = `${m.folder}-${m.name}-${id}`;
    const links = [
      `[OBJ](colourways/${m.name}-${id}.obj)`,
      ...(shared[id]
        ? [
            `[texture](${units}${name}.png)`,
            `[normals](${units}${shared[id].normals})`,
            `[s3o](../../recoil/objects3d/${name}.s3o)`,
          ]
        : []),
    ];
    const picture = baked
      ? `<img src="previews/${id}.png" width="${PREVIEW_SHOWN}" alt="${m.name} in ${id}"><br>`
      : "";
    return `${picture}\`${id}\`<br>${links.join(", ")}`;
  };
  return [
    breadcrumbs(
      [TOP, "../../README.md"],
      [m.folder, "../README.md"],
      [m.name, ""],
    ),
    "",
    `# ${m.name}`,
    "",
    `${colourways(m.ids.length)}. ${size(scales.mm, "mm")} in the STL and OBJ files, and ${size(scales.elmos, "elmos")} as a Recoil model. The [package README](../../README.md) says what each file is.`,
    "",
    `Shared by every colourway: ${files.join(", ")}.`,
    "",
    grid(m.ids.map(cell)),
  ].join("\n");
}

/** The line in package-README.md that the catalogue replaces. */
const CATALOGUE = "<!-- catalogue -->";

/** Every model in the package, by folder, for the package README. */
function catalogue(folders: Map<string, Listed[]>, baked: boolean): string {
  const sections = [...folders].map(([folder, models]) =>
    [
      `### [${folder}](${folder}/)`,
      "",
      FOLDERS[folder],
      "",
      grid(models.map((m) => modelCell(m, `${folder}/${m.name}/`, baked))),
    ].join("\n"),
  );
  return [
    ...sections,
    "### [recoil](recoil/)",
    "",
    "Every model and colourway above as a Recoil `.s3o` model with its textures, ready to copy into a game or map archive.",
    "",
  ].join("\n");
}

/**
 * recoil/'s README. GitHub cannot list a folder with as many files as
 * objects3d/ and unittextures/ hold, so this links to each model's page,
 * whose colourways link to their .s3o files.
 */
function recoilReadme(folders: Map<string, Listed[]>): string {
  return [
    breadcrumbs([TOP, "../README.md"], ["recoil", ""]),
    "",
    "# recoil",
    "",
    "Every model and colourway as a Recoil `.s3o` model in `objects3d/`, with its textures in `unittextures/`. These folders are too large for GitHub to list, so find a model below. Its page links to the `.s3o` of each colourway. The [package README](../README.md) says what each file is.",
    "",
    ...[...folders].flatMap(([folder, models]) => [
      `## [${folder}](../${folder}/)`,
      "",
      ...models.map(
        (m) =>
          `- [\`${m.name}\`](../${folder}/${m.name}/), ${colourways(m.ids.length)}`,
      ),
      "",
    ]),
  ].join("\n");
}

/** The package README with its catalogue, recoil/'s README and each folder's README. */
export function writeIndexes(
  pkg: string,
  folders: Map<string, Listed[]>,
  baked: boolean,
) {
  const template = readFileSync(
    new URL("./package-README.md", import.meta.url).pathname,
    "utf8",
  );
  if (!template.includes(CATALOGUE))
    throw new Error(`package-README.md has no ${CATALOGUE} line`);
  writeFileSync(
    `${pkg}README.md`,
    template.replace(CATALOGUE, catalogue(folders, baked)),
  );
  writeFileSync(`${pkg}recoil/README.md`, recoilReadme(folders));
  for (const [folder, models] of folders)
    writeFileSync(
      `${pkg}${folder}/README.md`,
      [
        breadcrumbs([TOP, "../README.md"], [folder, ""]),
        "",
        `# ${folder}`,
        "",
        FOLDERS[folder],
        "",
        grid(models.map((m) => modelCell(m, `${m.name}/`, baked))),
      ].join("\n"),
    );
}
