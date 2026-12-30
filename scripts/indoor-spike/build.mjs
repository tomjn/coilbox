// Writes the map of the test room of issue #7488 to docs/reports/indoor-spike/, which git
// ignores. README.md says how to run it.
//
//   node scripts/indoor-kit/tools/sheet.mjs
//   bun scripts/indoor-spike/build.mjs
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { fbm, hash2 } from "../indoor-kit/field.mjs";
import { BEYOND, CLOSE, expectations, FAR, GUN, NEAR } from "./expect.mjs";
import { png, png16 } from "./files.mjs";
import { heightPicture, heights, pictures, regions, SIDE } from "./ground.mjs";
import {
  bayLua,
  FLOOR,
  features,
  lua,
  MAP,
  MASS,
  roomsLua,
  SOFT_TYPE,
  softAt,
  stations,
} from "./layout.mjs";
import { definitions, writeModels, writeSheet } from "./models.mjs";
import { drawHeights, drawModels, drawPlan } from "./view.mjs";

const HERE = new URL("./", import.meta.url).pathname;
const REPO = new URL("../../", import.meta.url).pathname;
const OUT = `${REPO}docs/reports/indoor-spike/`;
const MAPS = `${OUT}coilbox-indoor-spike.sdd/`;
const SOURCE = `${OUT}source/`;
const NAME = "coilbox_indoor_spike";
/** The map compiler of coilbox. `bun tauri dev` puts it there. */
const COMPILER =
  process.env.MAPCOMPILE ?? `${REPO}src-tauri/mapconv/mapcompile`;

for (const folder of [
  "",
  "LuaGaia/Gadgets",
  "features",
  "mapconfig/featureplacer",
  "maps",
  "objects3d",
  "unittextures",
])
  mkdirSync(`${MAPS}${folder}`, { recursive: true });
mkdirSync(SOURCE, { recursive: true });
const say = (text) => console.log(text);

// ---------------- ground ----------------
const land = regions();
const h = heights(land);
const { picture, low, high } = heightPicture(h);
writeFileSync(`${SOURCE}height.png`, png16(picture, SIDE, SIDE));
const ground = pictures(land);
png(`${SOURCE}colour.png`, ground.colour, MAP, MAP, true);
for (const [name, data] of [
  ["specular", ground.shine],
  ["glow", ground.glow],
  ["normal", ground.normal],
])
  png(`${MAPS}maps/cis_${name}.png`, data, ground.half, ground.half, true);
{
  // The engine adds this to the ground, less its middle grey.
  const grey = new Uint8Array(16 * 16 * 4).fill(127);
  png(`${MAPS}maps/cis_detail.png`, grey, 16, 16);
  const small = new Uint8Array(512 * 512 * 4).fill(255);
  for (let j = 0; j < 512; j++)
    for (let i = 0; i < 512; i++) {
      const from = (j * 8 * MAP + i * 8) * 4;
      small.set(ground.colour.subarray(from, from + 3), (j * 512 + i) * 4);
    }
  png(`${SOURCE}minimap.png`, small, 512, 512);
  // One metal spot at each start, so that a game that looks for some finds them.
  const metal = new Uint8Array(256 * 256 * 4);
  for (const [x, z] of [
    [12, 60],
    [160, 118],
  ])
    metal[(z * 256 + x) * 4] = 255;
  png(`${SOURCE}metal.png`, metal, 256, 256);
  const type = new Uint8Array(256 * 256 * 4);
  for (let j = 0; j < 256; j++)
    for (let i = 0; i < 256; i++)
      if (softAt(i * 16 + 8, j * 16 + 8))
        type.fill(SOFT_TYPE, (j * 256 + i) * 4, (j * 256 + i) * 4 + 3);
  png(`${SOURCE}type.png`, type, 256, 256);
}
say(`heights from ${low} to ${high}`);

// ---------------- the sky ----------------
/** A dark sky with stars, as an uncompressed cube map. The engine drew a flat panorama black
 *  on a Mac. It turns each face over and swaps up and down, which stars do not mind. */
function starrySky(size) {
  const head = Buffer.alloc(128);
  head.write("DDS ", 0, "ascii");
  const put = (field, v) => head.writeUInt32LE(v >>> 0, 4 + field * 4);
  put(0, 124);
  put(1, 0x100f);
  put(2, size);
  put(3, size);
  put(4, size * 4);
  put(18, 32);
  put(19, 0x41);
  put(21, 32);
  put(22, 0x00ff0000);
  put(23, 0x0000ff00);
  put(24, 0x000000ff);
  put(25, 0xff000000);
  put(26, 0x1008);
  put(27, 0xfe00);
  const body = Buffer.alloc(6 * size * size * 4, 255);
  for (let face = 0; face < 6; face++)
    for (let j = 0; j < size; j++)
      for (let i = 0; i < size; i++) {
        const o = ((face * size + j) * size + i) * 4;
        const cloud = fbm(i * 0.012, j * 0.012, 60 + face, 4);
        const star = hash2(i, j, 70 + face);
        const bright =
          star > 0.9975 ? 90 + ((star - 0.9975) / 0.0025) * 165 : 0;
        body[o] = Math.min(255, 22 + cloud * 34 + bright);
        body[o + 1] = Math.min(255, 12 + cloud * 18 + bright);
        body[o + 2] = Math.min(255, 12 + cloud * 20 + bright);
      }
  return Buffer.concat([head, body]);
}
writeFileSync(`${MAPS}maps/cis_sky.dds`, starrySky(512));

// ---------------- models ----------------
if (!existsSync(`${REPO}scripts/indoor-kit/data/panels.json`))
  throw new Error("first run: node scripts/indoor-kit/tools/sheet.mjs");
const sheet = writeSheet(`${MAPS}unittextures/`);
const models = writeModels(`${MAPS}objects3d/`);
writeFileSync(`${MAPS}features/coilbox_indoor_spike.lua`, definitions(models));

// ---------------- features ----------------
const short = (rot) => {
  const heading = Math.round((rot / 360) * 65536) % 65536;
  return heading > 32767 ? heading - 65536 : heading;
};
/** mapcompile keeps 32767 - degrees / 360 * 65535, and the engine cuts the fraction off. */
const degrees = (rot) => {
  const heading = short(rot);
  const kept = heading > 0 ? heading + 0.5 : heading - 0.5;
  return ((32767 - kept) / 65535) * 360;
};
writeFileSync(
  `${SOURCE}features.txt`,
  features
    .filter((f) => !f.lua)
    .map(
      (f) =>
        `${f.type} ${f.x.toFixed(2)} -500000 ${f.z.toFixed(2)} ${degrees(f.rot).toFixed(4)}`,
    )
    .join("\n"),
);
writeFileSync(
  `${MAPS}mapconfig/featureplacer/config.lua`,
  `return { objectlist = {
${features
  .filter((f) => f.lua)
  .map((f) => `	${lua({ name: f.type, x: f.x, z: f.z, rot: short(f.rot) })},`)
  .join("\n")}
} }
`,
);

// ---------------- Lua ----------------
const handler = 'VFS.Include("LuaGadgets/gadgets.lua", nil, VFS.BASE)\n';
writeFileSync(`${MAPS}LuaGaia/main.lua`, handler);
writeFileSync(`${MAPS}LuaGaia/draw.lua`, handler);
copyFileSync(`${HERE}walls.lua`, `${MAPS}LuaGaia/Gadgets/coilbox_walls.lua`);
copyFileSync(
  `${REPO}lua/feature-placer/luagaia/gadgets/coilbox_feature_placer.lua`,
  `${MAPS}LuaGaia/Gadgets/coilbox_feature_placer.lua`,
);
writeFileSync(`${MAPS}mapconfig/coilbox_rooms.lua`, roomsLua());
writeFileSync(`${MAPS}mapconfig/coilbox_spike_bay.lua`, bayLua());
const expected = expectations(h);
writeFileSync(
  `${MAPS}mapconfig/coilbox_spike.lua`,
  `return ${lua({ ...stations, gun: GUN, near: NEAR, beyond: BEYOND, close: CLOSE, far: FAR, expected })}\n`,
);
writeFileSync(
  `${MAPS}mapinfo.lua`,
  `return {
	name = "Coilbox indoor spike",
	shortname = "Coilbox indoor spike",
	description = "The test room of coilbox issue 7488",
	author = "coilbox",
	version = "1",
	mapfile = "maps/${NAME}.smf",
	modtype = 3,
	depend = { "Map Helper v1" },
	maphardness = 100,
	notDeformable = false,
	terrainTypes = {
		[0] = { name = "Protected", hardness = 1000000000, receiveTracks = true },
		[${SOFT_TYPE}] = { name = "Soft", hardness = 1, receiveTracks = true },
	},
	gravity = 130,
	tidalStrength = 0,
	maxMetal = 2,
	extractorRadius = 50,
	voidWater = false,
	voidGround = true,
	autoShowMetal = false,
	smf = { minheight = ${low}, maxheight = ${high} },
	atmosphere = {
		minWind = 5,
		maxWind = 5,
		fogStart = 0.9,
		fogEnd = 1,
		fogColor = { 0.05, 0.05, 0.09 },
		skyColor = { 0.05, 0.05, 0.09 },
		sunColor = { 1, 0.89, 0.74 },
		cloudDensity = 0,
		skyBox = "cis_sky.dds",
	},
	resources = {
		detailTex = "cis_detail.png",
		specularTex = "cis_specular.png",
		detailNormalTex = "cis_normal.png",
		-- No skyReflectModTex: engine 2026.11.08 then drops its full ground shader (README.md).
		lightEmissionTex = "cis_glow.png",
	},
	lighting = {
		sunDir = { -0.7, 0.85, 0.45 },
		groundAmbientColor = { 0.42, 0.44, 0.5 },
		groundDiffuseColor = { 0.8, 0.72, 0.6 },
		groundSpecularColor = { 0.8, 0.75, 0.65 },
		groundShadowDensity = 0.8,
		unitAmbientColor = { 0.42, 0.44, 0.5 },
		unitDiffuseColor = { 0.8, 0.72, 0.6 },
		unitSpecularColor = { 0.8, 0.75, 0.65 },
		unitShadowDensity = 0.8,
	},
	teams = {
		[0] = { startpos = { x = 200, z = 960 } },
		[1] = { startpos = { x = 2560, z = 1888 } },
	},
}
`,
);

// ---------------- the map itself ----------------
const run = spawnSync(
  COMPILER,
  [
    "-t",
    "colour.png",
    "-h",
    "height.png",
    "-m",
    "metal.png",
    "-z",
    "type.png",
    "-minimap",
    "minimap.png",
    "-features",
    "features.txt",
    "-minh",
    String(low),
    "-maxh",
    String(high),
    "-ct",
    "1",
    "-o",
    `${MAPS}maps/${NAME}`,
  ],
  { cwd: SOURCE, encoding: "utf8" },
);
writeFileSync(`${OUT}mapcompile.log`, `${run.stdout}\n${run.stderr}`);
if (run.status !== 0)
  throw new Error(`mapcompile failed, see ${OUT}mapcompile.log`);

// ---------------- pictures and tables for people ----------------
drawHeights(h, FLOOR, MASS, `${OUT}look-heights.png`);
drawPlan(ground.colour, `${MAPS}objects3d/`, sheet, `${OUT}look-plan.png`);
const names = drawModels(
  models,
  `${MAPS}objects3d/`,
  sheet,
  `${OUT}look-models.png`,
);
writeFileSync(`${OUT}look-models.txt`, `${names.join("\n")}\n`);
const yes = (v) => (v ? "yes" : "no");
const table = [
  "What the engine should answer, by the formulas in its source.",
  "",
  "Lanes: low is an eye at 36, tall one at 83. Shots are level lines at 20 over the floor.",
  "",
  "| Lane | What | Low eye sees through | Tall eye sees through | Shots that get through | A walker has a path | Wheels have a path |",
  "|---|---|---|---|---|---|---|",
  ...expected.lanes.map((l) => {
    const { what } = stations.C.find((c) => c.id === l.id);
    return `| ${l.id} | ${what} | ${yes(l.sightLow)} | ${yes(l.sightTall)} | ${l.through} of ${l.shots} | ${yes(l.walker)} | ${yes(l.wheels)} |`;
  }),
  "",
  "| Wall | Low eye sees over | Tall eye sees over | A level shot gets through |",
  "|---|---|---|---|",
  ...expected.walls.map(
    (w) =>
      `| ${w.id} | ${yes(w.sightLow)} | ${yes(w.sightTall)} | ${yes(w.shot)} |`,
  ),
  "",
];
writeFileSync(`${OUT}expected.md`, table.join("\n"));
say(table.join("\n"));
const triangles = new Map(models.map((m) => [m.type, m.triangles]));
const sum = features.reduce((n, f) => n + triangles.get(f.type), 0);
say(
  `${features.length} features of ${models.length} types, ${(sum / features.length).toFixed(0)} triangles each on average`,
);
say(readFileSync(`${OUT}mapcompile.log`, "utf8").trim().split("\n").at(-1));
