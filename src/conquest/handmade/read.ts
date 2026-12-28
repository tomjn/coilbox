import { t } from "@lingui/core/macro";
import { decodeContainerText, readContainer } from "../../container/container";
import { parseGameIdentity } from "../../container/gameIdentity";
import { sameGameFamily } from "../../content/resolveContent";
import {
  MapRouteError,
  type MapRunKind,
  routeAcrossMap,
} from "../../runlite/mapRun";
import { parseScenarioJson } from "../../scenario/model";
import {
  parseScenarioPayload,
  scenarioImportErrorMessage,
} from "../../scenario/transfer";
import { type ImageSize, surroundFit } from "../galaxy3d/handmadeEdge";
import type {
  GalaxyDoc,
  GalaxyNode,
  LinkKind,
  NodeBattleSpec,
  NodeScenario,
} from "../model";
import { MIN_DIFFICULTY, NEUTRAL } from "../model";
import type { HandmadeMapError } from "./errors";
import { handmadeMapFingerprint } from "./fingerprint";
import {
  describeProvince,
  globeSurroundMessage,
  landFiles,
  MANIFEST_FILE,
  parseManifest,
  type ResolvedManifest,
  unpaintedRegionsMessage,
} from "./manifest";
import {
  type ProvincePixels,
  type TracedMap,
  type TraceInput,
  traceWithinLimit,
} from "./trace";

/**
 * What a location's battle holds when the author left it out: an empty map
 * name. `NodeBattleSpec` has no optional form, and an empty name is the one
 * value `parseGalaxyJson` already treats as "no playable battle", so nothing
 * can launch it by mistake. Starting a conquest fills these from the
 * difficulty tiers (issue #3509). Test with {@link hasBlankBattle}.
 */
export const BLANK_BATTLE_MAP = "";

/** Whether the author left this location's battle for coilbox to pick. */
export function hasBlankBattle(node: { battle: NodeBattleSpec }): boolean {
  return node.battle.mapName === BLANK_BATTLE_MAP;
}

/** The error for a file `map.json` names that the folder does not have. */
export function missingFileMessage(
  what: "province image" | "picture" | "heightmap",
  file: string,
): string {
  switch (what) {
    case "province image":
      return t`${MANIFEST_FILE} names the province image "${file}", but the folder has no file with that name.`;
    case "picture":
      return t`${MANIFEST_FILE} names the picture "${file}", but the folder has no file with that name.`;
    case "heightmap":
      return t`${MANIFEST_FILE} names the heightmap "${file}", but the folder has no file with that name.`;
  }
}

export interface HandmadeMapInput {
  /** The text of `map.json`, as read from the folder. */
  manifest: string;
  /** The province image, decoded. A land map needs it, a starmap has none. */
  provinces?: ProvincePixels;
  /**
   * The size of the map picture in pixels. Its pixels are not needed. A land
   * map needs it, a starmap has none.
   */
  picture?: { width: number; height: number };
  /** The size of the heightmap in pixels, when the map has one. */
  heightmap?: ImageSize;
  /**
   * The sizes of the surround's two images. Either is absent when the file
   * cannot be opened as an image.
   */
  surround?: { picture?: ImageSize; heightmap?: ImageSize };
  /**
   * Turn a file name from the manifest into a URL the webview can load, or
   * undefined when the folder has no such file.
   */
  urlFor: (fileName: string) => string | undefined;
  /**
   * The text of each scenario file the manifest names, by file name. A file
   * that is in the folder but could not be read is left out.
   */
  scenarios?: Record<string, string>;
  /**
   * The province image as already traced from {@link traceInputOf}, or null when
   * it has too much detail to trace. Without it the reader traces here, which
   * holds up the page.
   */
  traced?: TracedMap | null;
  /** The `createdAt` and `updatedAt` of the document. Defaults to empty. */
  now?: string;
}

export type HandmadeMapResult =
  | { ok: true; doc: GalaxyDoc; warnings?: HandmadeMapError[] }
  | { ok: false; errors: HandmadeMapError[] };

const pairKey = (a: string, b: string) => (a < b ? `${a}\0${b}` : `${b}\0${a}`);

/** Map units are arbitrary, so three decimals is finer than any picture. */
const round = (v: number) => Math.round(v * 1000) / 1000;

/**
 * What the reader works out about a map before it decides whether the map can
 * be played: the checked manifest, the locations and their links, and every
 * problem found. The map editor draws from these, so it shows a map that has
 * problems. `manifest` is undefined when the parser refuses `map.json`. A land
 * map whose images are missing has no locations here, only the errors.
 */
export interface HandmadeMapParts {
  manifest?: ResolvedManifest;
  nodes: GalaxyNode[];
  links: [string, string][];
  /** The kind of each link, for a land map. A starmap has only lanes. */
  linkKinds?: [string, string, LinkKind][];
  /**
   * Every pair of provinces that touch on the regions image, before the
   * manifest's `blockedBorders`, `crossings` and `roads` are applied. A road
   * along a border has replaced the border in `linkKinds` and is still here.
   * Empty for a starmap.
   */
  borders: [string, string][];
  blockedBorders: [string, string][];
  errors: HandmadeMapError[];
  warnings: HandmadeMapError[];
}

/** The parts, as {@link readHandmadeMap} goes on from them. */
interface ReadParts extends HandmadeMapParts {
  land?: { image: ProvincePixels; picture: ImageSize };
  pictureUrl: string;
  heightmapUrl?: string;
}

/** Read a map as far as its parts. See {@link HandmadeMapParts}. */
export function readHandmadeMapParts(
  input: HandmadeMapInput,
): HandmadeMapParts {
  const {
    land: _land,
    pictureUrl: _url,
    heightmapUrl: _h,
    ...parts
  } = readParts(input);
  return parts;
}

/** The parts of a map read no further than its manifest. */
const nothingRead = () => ({
  nodes: [],
  links: [],
  borders: [],
  blockedBorders: [],
  pictureUrl: "",
});

/** What the tracer needs to trace the province image of `manifest`. */
export function traceInputOf(
  manifest: ResolvedManifest,
  image: ProvincePixels,
): TraceInput {
  return {
    image,
    colors: manifest.provinces.map((p) => p.color),
    background: manifest.background,
  };
}

function readParts(input: HandmadeMapInput): ReadParts {
  const { manifest, errors, warnings = [] } = parseManifest(input.manifest);
  if (!manifest) {
    return { errors, warnings, ...nothingRead() };
  }

  const space = manifest.kind === "space";
  const { provinces: image, picture } = input;
  if (!space && !(image && picture)) {
    const { picture: pictureFile, provinces: provincesFile } =
      landFiles(manifest);
    const missing: HandmadeMapError[] = [];
    if (!image) {
      missing.push(
        provincesFile === undefined
          ? {
              code: "file-missing",
              file: MANIFEST_FILE,
              message: unpaintedRegionsMessage(),
            }
          : {
              code: "file-missing",
              file: provincesFile,
              message: missingFileMessage("province image", provincesFile),
            },
      );
    }
    if (!picture) {
      missing.push({
        code: "file-missing",
        file: pictureFile,
        message: missingFileMessage("picture", pictureFile),
      });
    }
    return { manifest, errors: missing, warnings, ...nothingRead() };
  }
  /** The images of a land map. A starmap has none, and ignores any it is given. */
  const land = !space && image && picture ? { image, picture } : undefined;

  let pictureUrl = "";
  let heightmapUrl: string | undefined;
  if (land) {
    if (
      land.image.width !== land.picture.width ||
      land.image.height !== land.picture.height
    ) {
      // An image handed in for a manifest that names none has no name to show.
      const { picture: pictureFile, provinces: provincesFile = "" } =
        landFiles(manifest);
      const provincesWidth = land.image.width;
      const provincesHeight = land.image.height;
      const pictureWidth = land.picture.width;
      const pictureHeight = land.picture.height;
      errors.push({
        code: "size-mismatch",
        provinces: { width: land.image.width, height: land.image.height },
        picture: { width: land.picture.width, height: land.picture.height },
        message: t`The province image "${provincesFile}" is ${provincesWidth} by ${provincesHeight} pixels and the map picture "${pictureFile}" is ${pictureWidth} by ${pictureHeight}. They must be the same size.`,
      });
    }

    const url = (what: "picture" | "heightmap", file: string): string => {
      const found = input.urlFor(file);
      if (found !== undefined) return found;
      errors.push({
        code: "file-missing",
        file,
        message: missingFileMessage(what, file),
      });
      return "";
    };
    pictureUrl = url("picture", landFiles(manifest).picture);
    heightmapUrl =
      manifest.files.heightmap === undefined
        ? undefined
        : url("heightmap", manifest.files.heightmap);
  }

  manifest.models.forEach((placed, i) => {
    if (!("file" in placed.model)) return;
    const { file } = placed.model;
    if (input.urlFor(file) !== undefined) return;
    errors.push({
      code: "file-missing",
      file,
      message: t`${MANIFEST_FILE}: models[${i}] names the model file "${file}", but the folder has no file with that name.`,
    });
  });

  // A starmap has no province image to trace. Its lanes are trusted unless one
  // names an unknown star.
  let traceTrusted = !errors.some((e) => e.code === "unknown-location");
  let traced: TracedMap | undefined;
  if (land) {
    const result =
      input.traced === undefined
        ? traceWithinLimit(traceInputOf(manifest, land.image))
        : input.traced;
    if (!result) {
      const { provinces: file = "" } = landFiles(manifest);
      errors.push({
        code: "image-too-detailed",
        file,
        message: t`The province image "${file}" has too many small pieces or ragged edges for coilbox to read. Paint each province as one larger area with a plainer edge.`,
      });
      return { manifest, errors, warnings, ...nothingRead() };
    }
    traced = result;
    for (const region of traced.unlisted) {
      traceTrusted = false;
      const { color, x, y } = region;
      errors.push({
        code: "color-not-listed",
        ...region,
        message: t`The province image has the colour ${color} at pixel ${x}, ${y} (counted from the top left), but ${MANIFEST_FILE} lists no province with that colour. Add a province for it, or repaint the area.`,
      });
    }
    const shapes = traced.provinces;
    manifest.provinces.forEach((p, i) => {
      if (shapes[i]) return;
      traceTrusted = false;
      const province = describeProvince(p.name, p.color);
      errors.push({
        code: "province-not-painted",
        id: p.id,
        name: p.name,
        color: p.color,
        message: t`The province ${province} is listed in ${MANIFEST_FILE}, but its colour is not painted anywhere on the province image. Check the colour matches exactly.`,
      });
    });
  }

  // Pixels to map units.
  const sx = land ? manifest.size.width / land.image.width : 1;
  const sy = land ? manifest.size.height / land.image.height : 1;

  const battleOf = (battle: NodeBattleSpec | undefined): NodeBattleSpec =>
    battle ?? { mapName: BLANK_BATTLE_MAP };
  /**
   * The scenario a location names, read and checked. Every problem with it is
   * reported with the location's name, so the author knows where to look.
   */
  const scenarioOf = (l: {
    id: string;
    name: string;
    scenario?: string;
  }): NodeScenario | undefined => {
    const file = l.scenario;
    if (file === undefined) return undefined;
    const at = { id: l.id, name: l.name, file };
    const name = l.name;
    if (input.urlFor(file) === undefined) {
      errors.push({
        code: "scenario-missing",
        ...at,
        message: t`${MANIFEST_FILE}: "${name}" names the scenario file "${file}", but the folder has no file with that name.`,
      });
      return undefined;
    }
    const invalid = (message: string) => {
      errors.push({
        code: "scenario-invalid",
        ...at,
        message,
      });
      return undefined;
    };
    const text = input.scenarios?.[file];
    if (text === undefined) {
      return invalid(
        t`The scenario file "${file}" for "${name}" cannot be used. The file could not be read.`,
      );
    }
    const read = readScenarioFile(text);
    if (!read.ok) {
      const why = read.why;
      return invalid(
        t`The scenario file "${file}" for "${name}" cannot be used. ${why}`,
      );
    }
    const { doc, media, shortname } = read;
    if (!doc.setup.gameName || !doc.setup.mapName) {
      return invalid(
        t`The scenario file "${file}" for "${name}" cannot be used. It has no game and map yet. Set it up in the scenario builder and export it again.`,
      );
    }
    const { game } = manifest;
    const otherShortname =
      shortname !== undefined &&
      shortname.toLowerCase() !== game.shortname.toLowerCase();
    const otherFamily =
      game.pinnedName !== undefined &&
      !sameGameFamily(doc.setup.gameName, game.pinnedName);
    if (otherShortname || otherFamily) {
      const scenarioGame = doc.setup.gameName;
      const mapGame = game.pinnedName ?? game.shortname;
      errors.push({
        code: "scenario-wrong-game",
        ...at,
        game: doc.setup.gameName,
        message: t`The scenario file "${file}" for "${name}" is for the game "${scenarioGame}", and this map is for "${mapGame}". A location can only play a scenario made for the map's game.`,
      });
      return undefined;
    }
    return { file, doc, media };
  };
  /** A scenario location fights on the scenario's map whenever it is a skirmish. */
  const scenarioBattle = (scenario: NodeScenario): NodeBattleSpec => ({
    mapName: scenario.doc.setup.mapName,
  });

  const nodes: GalaxyNode[] = [];
  /** How each location is named in a message, by id. */
  const described = new Map<string, string>();
  manifest.provinces.forEach((p, i) => {
    const shape = traced?.provinces[i];
    described.set(p.id, describeProvince(p.name, p.color));
    const scenario = scenarioOf(p);
    if (!shape) return;
    nodes.push({
      id: p.id,
      name: p.name,
      pos: p.anchor ?? [
        round(shape.anchor[0] * sx),
        round(shape.anchor[1] * sy),
      ],
      outline: shape.pieces.map((ring) =>
        ring.map(([x, y]): [number, number] => [round(x * sx), round(y * sy)]),
      ),
      owner: p.owner ?? NEUTRAL,
      kind: p.capital ? "capital" : undefined,
      difficulty: p.difficulty ?? MIN_DIFFICULTY,
      blurb: p.blurb,
      battle: scenario ? scenarioBattle(scenario) : battleOf(p.battle),
      scenario,
    });
  });
  for (const l of manifest.locations) {
    described.set(l.id, `"${l.name}"`);
    const scenario = scenarioOf(l);
    nodes.push({
      id: l.id,
      name: l.name,
      pos: l.pos,
      owner: l.owner ?? NEUTRAL,
      kind: l.capital ? "capital" : undefined,
      difficulty: l.difficulty ?? MIN_DIFFICULTY,
      blurb: l.blurb,
      battle: scenario ? scenarioBattle(scenario) : battleOf(l.battle),
      scenario,
      ...(l.star ? { star: { spectral: [...l.star.spectral] } } : {}),
    });
  }

  // Neighbours from the paint, then the manifest's changes to them. A road or
  // a crossing along an open border renames that link and does not add one. A
  // starmap has only its lanes.
  let linkKinds: [string, string, LinkKind][] | undefined;
  const blockedBorders: [string, string][] = [];
  const borders: [string, string][] = [];
  if (traced) {
    const kinds = new Map<string, [string, string, LinkKind]>();
    for (const [a, b] of traced.borders) {
      const pa = manifest.provinces[a].id;
      const pb = manifest.provinces[b].id;
      kinds.set(pairKey(pa, pb), [pa, pb, "border"]);
      borders.push([pa, pb]);
    }
    for (const [a, b] of manifest.blockedBorders) {
      if (kinds.delete(pairKey(a, b))) {
        blockedBorders.push([a, b]);
        continue;
      }
      const painted = (id: string) =>
        nodes.some((n) => n.id === id && n.outline);
      // An unpainted province already has its own error.
      if (!traceTrusted && !(painted(a) && painted(b))) continue;
      const first = described.get(a) ?? a;
      const second = described.get(b) ?? b;
      errors.push({
        code: "blocked-border-not-touching",
        a,
        b,
        message: t`${MANIFEST_FILE} blocks the border between ${first} and ${second}, but they do not touch on the province image.`,
      });
    }
    for (const [a, b] of manifest.crossings) {
      kinds.set(pairKey(a, b), [a, b, "crossing"]);
    }
    for (const [a, b] of manifest.roads) {
      kinds.set(pairKey(a, b), [a, b, "road"]);
    }
    linkKinds = [...kinds.values()];
  }
  const links: [string, string][] = linkKinds
    ? linkKinds.map(([a, b]): [string, string] => [a, b])
    : manifest.lanes.map(([a, b]): [string, string] => [a, b]);

  if (traceTrusted) {
    for (const stranded of findUnreachable(nodes, links)) {
      const node = stranded.node;
      const who = described.get(node.id) ?? node.id;
      const painted = Boolean(node.outline);
      const joined = stranded.group
        .map((id) => described.get(id) ?? id)
        .join(", ");
      const isolated = stranded.group.length === 0;
      let message: string;
      if (space) {
        message = isolated
          ? t`The star ${who} cannot be reached from the rest of the map. No lane joins it. Add a lane to it in ${MANIFEST_FILE}.`
          : t`The star ${who} cannot be reached from the rest of the map. It is joined only to ${joined}. Add a lane in ${MANIFEST_FILE}.`;
      } else if (painted) {
        message = isolated
          ? t`The province ${who} cannot be reached from the rest of the map. Nothing touches it. Add a crossing or a road in ${MANIFEST_FILE}, or paint it so it touches a neighbour.`
          : t`The province ${who} cannot be reached from the rest of the map. It is joined only to ${joined}. Add a crossing or a road in ${MANIFEST_FILE}, or paint it so it touches a neighbour.`;
      } else {
        message = isolated
          ? t`The location ${who} cannot be reached from the rest of the map. No road or crossing joins it. Add a road or a crossing to it in ${MANIFEST_FILE}.`
          : t`The location ${who} cannot be reached from the rest of the map. It is joined only to ${joined}. Add a road or a crossing to it in ${MANIFEST_FILE}.`;
      }
      errors.push({
        code: "unreachable",
        id: node.id,
        name: node.name,
        color: manifest.provinces.find((p) => p.id === node.id)?.color,
        message,
      });
    }
  }

  // The same route a run takes, so a map the reader accepts is one a run can
  // cross. It fails today only when the start or the goal is cut off from the
  // other, which is reported above as well.
  const { warpath } = manifest;
  if (warpath && traceTrusted) {
    try {
      routeAcrossMap({ nodes, links }, warpath.start, warpath.goal);
    } catch (e) {
      if (!(e instanceof MapRouteError)) throw e;
      const start = described.get(warpath.start) ?? warpath.start;
      const goal = described.get(warpath.goal) ?? warpath.goal;
      errors.push({
        code: "warpath-route",
        startId: warpath.start,
        goalId: warpath.goal,
        message: space
          ? t`A Warpath run cannot get from the start ${start} to the goal ${goal}. Join them with lanes in ${MANIFEST_FILE}.`
          : t`A Warpath run cannot get from the start ${start} to the goal ${goal}. Join them with a crossing or a road in ${MANIFEST_FILE}, or paint the land between them so it touches.`,
      });
    }
  }

  return {
    manifest,
    nodes,
    links,
    linkKinds,
    borders,
    blockedBorders,
    errors,
    warnings,
    land,
    pictureUrl,
    heightmapUrl,
  };
}

/**
 * Read a hand-made map folder into a galaxy document, or list everything that
 * is wrong with it.
 *
 * Errors come in two passes at most. A `map.json` that is not JSON, or has a
 * missing or wrong key, is reported alone, because nothing else can be trusted
 * until it is fixed. After that, every remaining problem with the manifest and
 * the images is reported together. The one exception is the check that every
 * location can be reached: it is skipped while a colour is unlisted or
 * unpainted or a link names an unknown location, since each of those makes
 * provinces look cut off when they are not. The Warpath route from the start
 * to the goal is skipped then too, for the same reason.
 */
export function readHandmadeMap(input: HandmadeMapInput): HandmadeMapResult {
  const {
    manifest,
    nodes,
    links,
    linkKinds,
    blockedBorders,
    errors,
    warnings,
    land,
    pictureUrl,
    heightmapUrl,
  } = readParts(input);
  if (!manifest || errors.length > 0) return { ok: false, errors };
  const space = manifest.kind === "space";
  const { warpath } = manifest;

  const surround = land
    ? readSurround(manifest, input, land.picture)
    : { warnings: [] as HandmadeMapError[], urls: undefined };
  warnings.push(...surround.warnings);

  const warpathKinds: Record<string, MapRunKind> = {};
  for (const l of [...manifest.provinces, ...manifest.locations]) {
    if (l.warpath?.kind) warpathKinds[l.id] = l.warpath.kind;
  }

  const playable = manifest.factions.filter((f) => f.playable !== false);
  const now = input.now ?? "";
  const doc: GalaxyDoc = {
    schemaVersion: 1,
    id: manifest.id,
    type: "conquest-galaxy",
    title: manifest.title,
    description: manifest.description ?? "",
    game: manifest.game,
    playerFactionId: manifest.playerFaction ?? playable[0].id,
    playableFactionIds: playable.map((f) => f.id),
    factions: manifest.factions.map(({ playable: _playable, ...f }) => f),
    nodes,
    links,
    ...(land
      ? {
          terrain: {
            image: pictureUrl,
            heightmap: heightmapUrl,
            ...(surround.urls ? { surround: surround.urls } : {}),
            width: manifest.size.width,
            height: manifest.size.height,
            heightScale: manifest.heightScale,
            projection: manifest.projection,
            weather: manifest.weather,
          },
          linkKinds,
          blockedBorders:
            blockedBorders.length > 0 ? blockedBorders : undefined,
        }
      : {}),
    models: manifest.models.length > 0 ? manifest.models : undefined,
    theme: { skin: space ? "galaxy" : "theatre" },
    ...(warpath
      ? {
          warpath: {
            startId: warpath.start,
            goalId: warpath.goal,
            kinds: warpathKinds,
          },
        }
      : {}),
    createdAt: now,
    updatedAt: now,
  };
  return {
    ok: true,
    doc: {
      ...doc,
      handmade: {
        mapId: doc.id,
        fingerprint: handmadeMapFingerprint(doc),
        ...(manifest.towns ? { towns: true } : {}),
      },
    },
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

/**
 * The surround `map.json` names, as URLs, or the reasons it cannot be used.
 * Never an error: a map with a wrong surround loads with its apron instead.
 */
function readSurround(
  manifest: ResolvedManifest,
  input: HandmadeMapInput,
  mapPicture: ImageSize,
): {
  urls?: { image: string; heightmap: string };
  warnings: HandmadeMapError[];
} {
  const files = manifest.files.surround;
  if (!files) return { warnings: [] };
  if (manifest.projection === "globe") {
    return {
      warnings: [
        { code: "surround-unusable", message: globeSurroundMessage() },
      ],
    };
  }
  const instead = t`The map uses a short fading edge instead.`;
  const warnings: HandmadeMapError[] = [];
  const warn = (problem: string) =>
    warnings.push({
      code: "surround-unusable",
      message: `${problem} ${instead}`,
    });
  const mapHeightmap = manifest.files.heightmap;
  if (mapHeightmap === undefined) {
    warn(
      t`${MANIFEST_FILE} names a surround in files.surround, but no heightmap in files.heightmap. A surround needs both.`,
    );
    return { warnings };
  }
  const check = (file: string, size: ImageSize | undefined) => {
    const url = input.urlFor(file);
    if (url === undefined) {
      warn(t`The surround file "${file}" is not in the map folder.`);
    } else if (!size) {
      warn(t`The surround file "${file}" could not be opened as an image.`);
    }
    return url !== undefined && size ? { url, size } : undefined;
  };
  const picture = check(files.picture, input.surround?.picture);
  const heightmap = check(files.heightmap, input.surround?.heightmap);
  if (!picture || !heightmap || !input.heightmap) return { warnings };
  const fit = surroundFit(
    { picture: mapPicture, heightmap: input.heightmap },
    { picture: picture.size, heightmap: heightmap.size },
  );
  if ("wrong" in fit) {
    if (fit.wrong === "heightmap") {
      const file = files.heightmap;
      const { width: wideWidth, height: wideHeight } = heightmap.size;
      const { width: mapWidth, height: mapHeight } = input.heightmap;
      warn(
        t`The surround heightmap "${file}" is ${wideWidth} by ${wideHeight} pixels and the heightmap "${mapHeightmap}" is ${mapWidth} by ${mapHeight}. The surround must add the same whole number of pixels to all four sides.`,
      );
    } else {
      const file = files.picture;
      const { width: wideWidth, height: wideHeight } = picture.size;
      const { width: wantWidth, height: wantHeight } = fit.expected;
      warn(
        t`The surround picture "${file}" is ${wideWidth} by ${wideHeight} pixels. It must be ${wantWidth} by ${wantHeight} to reach as far as the surround heightmap.`,
      );
    }
    return { warnings };
  }
  return { urls: { image: picture.url, heightmap: heightmap.url }, warnings };
}

/**
 * Read the text of a scenario file. An author has the file the scenario
 * builder exports, which carries the dialogue clips and names the game by its
 * shortname. The bare document is read too, because that is what coilbox
 * stores and what a bundled scenario may be.
 */
function readScenarioFile(
  text: string,
):
  | ({ ok: true; shortname?: string } & Pick<NodeScenario, "doc" | "media">)
  | { ok: false; why: string } {
  const bare = parseScenarioJson(text);
  if (bare) return { ok: true, doc: bare, media: {} };
  const read = readContainer(decodeContainerText(text), "scenario", (value) => {
    const payload = parseScenarioPayload(value);
    if (!payload) return null;
    const game = parseGameIdentity((value as { game?: unknown }).game);
    return { ...payload, shortname: game?.shortname };
  });
  if (!read.ok)
    return { ok: false, why: scenarioImportErrorMessage(read.error) };
  const { scenario, media, shortname } = read.payload;
  return { ok: true, doc: scenario, media, shortname };
}

/**
 * The locations with no route to the main body of the map, which is the
 * largest group of joined locations. `group` is the other locations each one
 * can still reach.
 */
function findUnreachable(
  nodes: GalaxyNode[],
  links: [string, string][],
): { node: GalaxyNode; group: string[] }[] {
  const next = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  for (const [a, b] of links) {
    next.get(a)?.push(b);
    next.get(b)?.push(a);
  }
  const groupOf = new Map<string, string[]>();
  let main: string[] = [];
  for (const n of nodes) {
    if (groupOf.has(n.id)) continue;
    const group = [n.id];
    groupOf.set(n.id, group);
    for (let i = 0; i < group.length; i++) {
      for (const id of next.get(group[i]) ?? []) {
        if (groupOf.has(id)) continue;
        groupOf.set(id, group);
        group.push(id);
      }
    }
    if (group.length > main.length) main = group;
  }
  return nodes
    .filter((n) => groupOf.get(n.id) !== main)
    .map((n) => ({
      node: n,
      group: (groupOf.get(n.id) ?? []).filter((id) => id !== n.id),
    }));
}
