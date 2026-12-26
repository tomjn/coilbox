import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { placeEntry, recoilFiles, withTexture2 } from "./package-layout";

/** A minimal .s3o: a 52 byte header whose last field points at tex2, then tex1 and tex2. */
function fakeS3o(tex1: string, tex2: string): Buffer {
  const t1 = Buffer.from(`${tex1}\0`);
  const t2 = Buffer.from(`${tex2}\0`);
  const head = Buffer.alloc(52);
  head.writeUInt32LE(52, 44);
  head.writeUInt32LE(52 + t1.length, 48);
  return Buffer.concat([head, t1, t2]);
}
const tex2Of = (s3o: Buffer) =>
  s3o.toString("latin1", s3o.readUInt32LE(48), s3o.length - 1);

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "package-layout-"));
});
afterEach(() => rmSync(root, { recursive: true }));

/** A cache entry for model `m` in folder `f` whose colourways a and b share a shape and c has its own. */
function entry(): string {
  const e = join(root, "cache/");
  const put = (path: string, body: string | Buffer) => {
    mkdirSync(dirname(e + path), { recursive: true });
    writeFileSync(e + path, body);
  };
  put("model/m.stl", "stl");
  put("model/m_ao.png", "ao");
  for (const id of ["a", "b", "c"]) {
    const name = `f-m-${id}`;
    put(`model/previews/${id}.png`, `preview ${id}`);
    put(`model/textures/${id}.png`, `colour ${id}`);
    put(
      `model/textures/${id}_normals.png`,
      id === "c" ? "normals c" : "normals ab",
    );
    put(`model/colourways/m-${id}.obj`, `mtllib m-${id}.mtl\n`);
    put(
      `model/colourways/m-${id}.mtl`,
      `newmtl m-${id}\nd 1\nmap_Kd ../textures/${id}.png\nmap_Bump ../textures/${id}_normals.png\n`,
    );
    put(`recoil/unittextures/${name}.png`, `colour ${id} rgba`);
    put(`recoil/unittextures/${name}_2.png`, id === "c" ? "pbr c" : "pbr ab");
    put(
      `recoil/unittextures/${name}_normals.png`,
      id === "c" ? "normals c" : "normals ab",
    );
    put(
      `recoil/objects3d/${name}.s3o`,
      fakeS3o(`${name}.png`, `${name}_2.png`),
    );
  }
  return e;
}

describe("withTexture2", () => {
  it("renames an s3o's second texture and keeps the rest", () => {
    const before = fakeS3o("x.png", "x_2.png");
    const after = withTexture2(before, "a-much-longer-name_2.png");
    expect(tex2Of(after)).toBe("a-much-longer-name_2.png");
    expect(after.subarray(0, 52 + 6)).toEqual(before.subarray(0, 52 + 6));
  });
});

describe("placeEntry", () => {
  it("puts nothing in recoil/ that recoilFiles does not name", () => {
    const pkg = join(root, "pkg/");
    placeEntry(entry(), pkg, "f", "m", ["a", "b", "c"]);
    const named = ["a", "b", "c"].flatMap((id) => recoilFiles(`f-m-${id}`));
    const placed = ["objects3d", "unittextures"].flatMap((dir) =>
      readdirSync(`${pkg}recoil/${dir}`).map((f) => `recoil/${dir}/${f}`),
    );
    expect(placed).toContain("recoil/unittextures/f-m-a_normals.png");
    expect(placed.filter((f) => !named.includes(f))).toEqual([]);
  });

  it("writes each image once and points every colourway at the shared copies", () => {
    const pkg = join(root, "pkg/");
    const shared = placeEntry(entry(), pkg, "f", "m", ["a", "b", "c"]);
    const u = `${pkg}recoil/unittextures/`;

    expect(existsSync(`${pkg}f/m/textures`)).toBe(false);
    for (const id of ["a", "b", "c"]) {
      expect(readFileSync(`${u}f-m-${id}.png`, "utf8")).toBe(
        `colour ${id} rgba`,
      );
      expect(existsSync(`${pkg}f/m/previews/${id}.png`)).toBe(true);
    }
    expect(existsSync(`${u}f-m-b_2.png`)).toBe(false);
    expect(existsSync(`${u}f-m-b_normals.png`)).toBe(false);
    expect(shared).toEqual({
      a: { texture2: "f-m-a_2.png", normals: "f-m-a_normals.png" },
      b: { texture2: "f-m-a_2.png", normals: "f-m-a_normals.png" },
      c: { texture2: "f-m-c_2.png", normals: "f-m-c_normals.png" },
    });

    const s3o = (id: string) =>
      readFileSync(`${pkg}recoil/objects3d/f-m-${id}.s3o`);
    expect(tex2Of(s3o("b"))).toBe("f-m-a_2.png");
    expect(tex2Of(s3o("c"))).toBe("f-m-c_2.png");

    expect(readFileSync(`${pkg}f/m/colourways/m-b.mtl`, "utf8")).toBe(
      "newmtl m-b\nd 1\nmap_Kd ../../../recoil/unittextures/f-m-b.png\nmap_Bump ../../../recoil/unittextures/f-m-a_normals.png\n",
    );
    expect(readFileSync(`${pkg}f/m/m.stl`, "utf8")).toBe("stl");
    expect(readFileSync(`${pkg}f/m/m_ao.png`, "utf8")).toBe("ao");
  });
});
