import { beforeEach, describe, expect, it, vi } from "vitest";

const stamps = vi.hoisted(() => vi.fn());
vi.mock("./bindings", () => ({ mcFileStamps: stamps }));

let files: typeof import("./imageFiles");
/** What is on disk: each path's stamp. */
let disk: Record<string, string | null>;
let moved: string[];

beforeEach(async () => {
  vi.resetModules();
  stamps.mockReset();
  disk = { "/a.png": "1", "/b.png": "1" };
  stamps.mockImplementation(async ({ paths }: { paths: string[] }) => ({
    stamps: paths.map((p) => disk[p] ?? null),
  }));
  files = await import("./imageFiles");
  moved = [];
  files.onImageMoved((path) => moved.push(path));
});

async function noteBoth() {
  await files.noteImage("/a.png");
  await files.noteImage("/b.png");
}

describe("refreshImages", () => {
  it("moves only the file whose stamp changed", async () => {
    await noteBoth();
    disk["/a.png"] = "2";
    expect(await files.refreshImages()).toBe(true);
    expect(moved).toEqual(["/a.png"]);
  });

  it("moves nothing when the stamps are the same", async () => {
    await noteBoth();
    expect(await files.refreshImages()).toBe(false);
    expect(moved).toEqual([]);
  });

  it("asks nothing when no picture has been read", async () => {
    expect(await files.refreshImages()).toBe(false);
    expect(stamps).not.toHaveBeenCalled();
  });

  it("moves nothing when the read's or the look's stamp cannot be had", async () => {
    stamps.mockRejectedValueOnce(new Error("no"));
    await files.noteImage("/a.png");
    expect(await files.refreshImages()).toBe(false);
    disk["/a.png"] = "2";
    stamps.mockRejectedValueOnce(new Error("no"));
    expect(await files.refreshImages()).toBe(false);
    expect(moved).toEqual([]);
  });

  it("moves a file that has gone, and not one that was never there", async () => {
    await files.noteImage("/a.png");
    await files.noteImage("/gone.png");
    delete disk["/a.png"];
    expect(await files.refreshImages()).toBe(true);
    expect(moved).toEqual(["/a.png"]);
  });

  it("does not move a file again that moved during the look", async () => {
    await files.noteImage("/a.png");
    disk["/a.png"] = "2";
    const look = files.refreshImages();
    files.imageMoved("/a.png");
    expect(await look).toBe(false);
    expect(moved).toEqual(["/a.png"]);
  });
});
