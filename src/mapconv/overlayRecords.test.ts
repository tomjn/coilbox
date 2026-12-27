import { describe, expect, it } from "vitest";

import type { OverlayFile } from "./bindings";
import { emptyMapDoc, type MapDoc, type PointOverlay } from "./mapDoc";
import { overlayDisk } from "./overlayDisk.testhelper";
import {
  addOverlay,
  deleteOverlay,
  renameOverlay,
  takeOverlay,
} from "./overlayEdits";
import {
  fileTaking,
  overlaysToWrite,
  overlayTakenIn,
  unusedFiles,
} from "./overlayFiles";
import {
  afterWrite,
  type FileRecord,
  fileInWay,
  freeKeys,
  holds,
  keysToRemove,
  planWrite,
  recordsOf,
  withNote,
} from "./overlayRecords";

const RED = "#ff0000";
const overlay = (key: string, x: number): PointOverlay => ({
  key,
  color: RED,
  kinds: [],
  points: [{ x, z: 0, rot: 0 }],
});
const foreign = (key: string, x: number, own = true): OverlayFile => ({
  key,
  own,
  overlay: { points: [{ x, z: 0 }] },
  error: null,
});

/** One computer: its disk, its settings and the projects opened on it. */
function computer() {
  const disk = overlayDisk();
  let records: FileRecord[] = [];
  /** A project as the Compile page has it open. */
  const open = (project: string, start: MapDoc = emptyMapDoc()) => {
    let past: MapDoc[] = [];
    let doc = start;
    let future: MapDoc[] = [];
    let outDir = "/m";
    const place = () => ({ project, outDir });
    const known = () => recordsOf(records, place());
    const change = (next: MapDoc) => {
      if (next === doc) return;
      past = [...past, doc];
      doc = next;
      future = [];
    };
    const send = (plan: ReturnType<typeof planWrite>) => {
      const before = disk.read(outDir);
      const done = disk.write({
        ...plan,
        outDir,
        overlays: overlaysToWrite(plan.overlays),
      });
      const after = disk.read(outDir);
      records = afterWrite(
        records,
        place(),
        plan.overlays,
        before,
        after,
        done.written,
      );
      return [...plan.left, ...done.skipped].map(({ key }) => key);
    };
    const at = (key: string) =>
      (doc.overlays ?? []).findIndex((one) => one.key === key);
    const find = (key: string) => {
      const file = disk.read(outDir).find((one) => one.key === key);
      if (!file) throw new Error(`no ${key}`);
      return file;
    };
    return {
      get doc() {
        return doc;
      },
      set outDir(dir: string) {
        outDir = dir;
      },
      /** Writes, and answers the keys of the overlays that were not written. */
      compile: () => send(planWrite(doc, disk.read(outDir), known())),
      undo() {
        const last = past.pop();
        if (last === undefined) return;
        future = [doc, ...future];
        doc = last;
      },
      redo() {
        const [next, ...rest] = future;
        if (next === undefined) return;
        past = [...past, doc];
        doc = next;
        future = rest;
      },
      /** The file that the author is asked about before the key is given. */
      asks: (key: string, by?: string) =>
        fileTaking(
          key,
          disk.read(outDir),
          freeKeys(
            disk.read(outDir),
            known(),
            by === undefined ? undefined : doc.overlays?.[at(by)]?.fileId,
          ),
        ),
      offers: () => {
        const files = disk.read(outDir);
        const removed = keysToRemove(doc, files, known());
        return unusedFiles(files, doc.overlays ?? [], removed).map(
          ({ key }) => key,
        );
      },
      inWay: () =>
        (doc.overlays ?? [])
          .filter((one) => fileInWay(one, disk.read(outDir), known()))
          .map(({ key }) => key),
      add: (key: string, x: number) => change(addOverlay(doc, overlay(key, x))),
      rename: (from: string, to: string) =>
        change(renameOverlay(doc, at(from), to)),
      remove: (key: string) => change(deleteOverlay(doc, at(key))),
      /** Use its points, in a new overlay or in the one that has the key. */
      take(key: string) {
        const file = find(key);
        if (!file.overlay) throw new Error(`${key} did not run`);
        const read = overlayTakenIn(key, file.overlay, RED);
        records = withNote(records, place(), file, read.fileId);
        change(
          at(key) < 0 ? addOverlay(doc, read) : takeOverlay(doc, at(key), read),
        );
      },
      /** The yes to a file of coilbox's when a key is given. */
      agree(key: string) {
        records = withNote(records, place(), find(key));
      },
      /** The yes to the file that is in the way of an overlay. */
      replace: (key: string) =>
        send({
          overlays: (doc.overlays ?? []).filter((one) => one.key === key),
          removed: [],
          takeOver: [key],
          left: [],
        }),
      /** The page closed and the project opened again, which ends the undo steps. */
      restart: () => {
        const next = open(project, JSON.parse(JSON.stringify(doc)));
        next.outDir = outDir;
        return next;
      },
    };
  };
  const xs = (outDir = "/m") =>
    Object.fromEntries(
      disk
        .read(outDir)
        .map((file) => [file.key, file.overlay?.points.map(({ x }) => x)]),
    );
  return {
    disk,
    open,
    xs,
    forget: () => {
      records = [];
    },
  };
}

describe("a file of another project (issue #7271)", () => {
  const other = () => {
    const pc = computer();
    pc.disk.put("/b", foreign("oil", 7));
    return pc;
  };

  it("is left by a project with an overlay of that key, which is told", () => {
    const pc = other();
    const mine = pc.open("/p");
    mine.add("oil", 1);
    expect(mine.compile()).toEqual([]);
    mine.outDir = "/b";
    expect(mine.inWay()).toEqual(["oil"]);
    expect(mine.compile()).toEqual(["oil"]);
    expect(pc.xs("/b")).toEqual({ oil: [7] });
    expect(pc.xs()).toEqual({ oil: [1] });
  });

  it("is left by a project that deleted its own", () => {
    const pc = other();
    const mine = pc.open("/p");
    mine.add("oil", 1);
    mine.compile();
    mine.remove("oil");
    mine.outDir = "/b";
    mine.compile();
    expect(pc.xs("/b")).toEqual({ oil: [7] });
    expect(mine.offers()).toEqual(["oil"]);
    mine.outDir = "/m";
    mine.compile();
    expect(pc.xs()).toEqual({});
  });

  it("is left by an overlay with no points", () => {
    const pc = other();
    const mine = pc.open("/p", {
      ...emptyMapDoc(),
      overlays: [{ ...overlay("oil", 1), points: [] }],
    });
    mine.outDir = "/b";
    expect(mine.compile()).toEqual(["oil"]);
    expect(pc.xs("/b")).toEqual({ oil: [7] });
  });

  it("can be replaced, and is this project's from then on", () => {
    const pc = other();
    const mine = pc.open("/p");
    mine.add("oil", 1);
    mine.outDir = "/b";
    mine.replace("oil");
    expect(pc.xs("/b")).toEqual({ oil: [1] });
    expect(mine.compile()).toEqual([]);
    mine.remove("oil");
    mine.compile();
    expect(pc.xs("/b")).toEqual({});
  });

  it("can have its points used by the overlay in its way", () => {
    const pc = other();
    const mine = pc.open("/p");
    mine.add("oil", 1);
    mine.outDir = "/b";
    mine.take("oil");
    expect(mine.inWay()).toEqual([]);
    expect(mine.compile()).toEqual([]);
    expect(pc.xs("/b")).toEqual({ oil: [7] });
    // The points it had before are not the file's.
    mine.undo();
    expect(mine.compile()).toEqual(["oil"]);
    expect(pc.xs("/b")).toEqual({ oil: [7] });
  });

  it("is one that another project wrote over this project's", () => {
    const pc = computer();
    const mine = pc.open("/p");
    mine.add("oil", 1);
    mine.compile();
    const theirs = pc.open("/q");
    theirs.add("oil", 1);
    expect(theirs.compile()).toEqual(["oil"]);
    theirs.replace("oil");
    // Also with the same points in it.
    expect(mine.compile()).toEqual(["oil"]);
    mine.remove("oil");
    mine.compile();
    expect(pc.xs()).toEqual({ oil: [1] });
  });

  it("is one that something else has put in place of this project's", () => {
    const pc = computer();
    const mine = pc.open("/p");
    mine.add("oil", 1);
    mine.compile();
    pc.disk.put("/m", foreign("oil", 7));
    expect(mine.compile()).toEqual(["oil"]);
    mine.remove("oil");
    mine.compile();
    expect(pc.xs()).toEqual({ oil: [7] });
  });
});

describe("this project's own file", () => {
  it("is written over with no question, also when it is opened again", () => {
    const pc = computer();
    const mine = pc.open("/p");
    mine.add("oil", 1);
    mine.compile();
    mine.outDir = "/b";
    mine.compile();
    mine.outDir = "/m";
    expect(mine.compile()).toEqual([]);
    const again = mine.restart();
    again.rename("oil", "gas");
    expect(again.asks("oil", "gas")).toBeUndefined();
    expect(again.compile()).toEqual([]);
    expect(pc.xs()).toEqual({ gas: [1] });
    expect(pc.xs("/b")).toEqual({ oil: [1] });
    again.outDir = "/b";
    again.compile();
    expect(pc.xs("/b")).toEqual({ gas: [1] });
  });

  it("is left when the records are lost, and offered", () => {
    const pc = computer();
    const mine = pc.open("/p");
    mine.add("oil", 1);
    mine.compile();
    pc.forget();
    expect(mine.compile()).toEqual(["oil"]);
    mine.remove("oil");
    mine.compile();
    expect(pc.xs()).toEqual({ oil: [1] });
    expect(mine.offers()).toEqual(["oil"]);
  });

  it("is removed when an undo takes its overlay away", () => {
    const pc = computer();
    const mine = pc.open("/p");
    mine.add("oil", 1);
    mine.compile();
    mine.undo();
    mine.compile();
    expect(pc.xs()).toEqual({});
    mine.redo();
    expect(mine.compile()).toEqual([]);
    expect(pc.xs()).toEqual({ oil: [1] });
  });

  it("is recorded when a later file failed the write", () => {
    const here = { project: "/p", outDir: "/m" };
    const [oil, gas] = [foreign("oil", 1), foreign("gas", 7)];
    const sent = [overlay("oil", 1), overlay("gas", 2)];
    // Only oil was written, and gas is as it was.
    const now = afterWrite([], here, sent, [gas], [oil, gas], []);
    expect(now).toEqual([{ ...here, key: "oil", holds: holds(oil) }]);
  });
});

describe("points taken in from a file (issue #7275)", () => {
  const taken = () => {
    const pc = computer();
    pc.disk.put("/m", foreign("oil", 7));
    const mine = pc.open("/p");
    mine.take("oil");
    return { pc, mine };
  };
  const renamed = () => {
    const both = taken();
    both.mine.rename("oil", "gas");
    both.mine.compile();
    expect(both.pc.xs()).toEqual({ gas: [7] });
    return both;
  };

  it("stay in the renamed file when both steps are undone", () => {
    const { pc, mine } = renamed();
    mine.undo();
    mine.undo();
    for (const open of [mine, mine.restart()]) {
      open.compile();
      expect(pc.xs()).toEqual({ gas: [7] });
      expect(open.offers()).toEqual(["gas"]);
    }
  });

  it("go back to the first file when only the rename is undone", () => {
    const { pc, mine } = renamed();
    mine.undo();
    mine.compile();
    expect(pc.xs()).toEqual({ oil: [7] });
    mine.undo();
    mine.compile();
    expect(pc.xs()).toEqual({ oil: [7] });
    mine.redo();
    mine.redo();
    mine.compile();
    expect(pc.xs()).toEqual({ gas: [7] });
  });

  it.each([false, true])(
    "go with the overlay when it is deleted (after a restart: %s)",
    (restart) => {
      const { pc, mine } = renamed();
      const now = restart ? mine.restart() : mine;
      now.remove("gas");
      now.compile();
      expect(pc.xs()).toEqual({});
    },
  );

  it("stay in a file when a delete and the taking are undone", () => {
    const { pc, mine } = taken();
    mine.compile();
    mine.remove("oil");
    mine.undo();
    mine.undo();
    mine.compile();
    expect(pc.xs()).toEqual({ oil: [7] });
  });

  it("stay when an overlay with that key was deleted before", () => {
    const pc = computer();
    const mine = pc.open("/p");
    mine.add("oil", 1);
    mine.remove("oil");
    pc.disk.put("/m", foreign("oil", 7));
    expect(mine.offers()).toEqual(["oil"]);
    mine.take("oil");
    mine.compile();
    mine.undo();
    mine.compile();
    expect(pc.xs()).toEqual({ oil: [7] });
  });

  it("stay in the first file while the new key's file is in the way", () => {
    const { pc, mine } = taken();
    mine.rename("oil", "gas");
    pc.disk.put("/m", foreign("gas", 8));
    expect(mine.compile()).toEqual(["gas"]);
    expect(pc.xs()).toEqual({ oil: [7], gas: [8] });
  });

  it("are asked about before another overlay takes their key", () => {
    const { pc, mine } = taken();
    mine.undo();
    expect(mine.asks("oil")).toBeTruthy();
    mine.add("oil", 1);
    expect(mine.compile()).toEqual(["oil"]);
    expect(pc.xs()).toEqual({ oil: [7] });
  });

  it("are not asked about when their own overlay takes the key back", () => {
    const { mine } = taken();
    mine.rename("oil", "gas");
    expect(mine.asks("oil", "gas")).toBeUndefined();
    expect(mine.asks("oil")).toBeTruthy();
  });
});

describe("a yes to a file of coilbox's", () => {
  it("is for the file as it was, and removes nothing", () => {
    const pc = computer();
    pc.disk.put("/m", foreign("oil", 7));
    const mine = pc.open("/p");
    mine.agree("oil");
    mine.add("oil", 1);
    mine.undo();
    mine.compile();
    expect(pc.xs()).toEqual({ oil: [7] });
    mine.redo();
    pc.disk.put("/m", foreign("oil", 8));
    expect(mine.compile()).toEqual(["oil"]);
    pc.disk.put("/m", foreign("oil", 7));
    expect(mine.compile()).toEqual([]);
    expect(pc.xs()).toEqual({ oil: [1] });
  });
});

it("takes no file away by a name that two files have", () => {
  const files = [foreign("oil", 1), foreign("Oil", 7)];
  const record = {
    ...{ project: "/p", outDir: "/m", key: "oil" },
    holds: holds(files[0]),
  };
  expect(keysToRemove(emptyMapDoc(), files, [record])).toEqual([]);
});

/** Numbers from 0 to 1 that are the same on each run (mulberry32). */
function numbers(seed: number) {
  let at = seed;
  return () => {
    at = (at + 0x6d2b79f5) | 0;
    let n = Math.imul(at ^ (at >>> 15), 1 | at);
    n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n;
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}

describe("any order of steps", () => {
  const KEYS = ["oil", "gas", "tar"];
  const PROJECTS = ["/p", "/q"];
  const FOLDERS = ["/m", "/b"];

  /** Two projects and two folders. `allowed` has, for each file, who may replace or
   *  remove it, and is kept apart from the records. */
  function run(seed: number) {
    const random = numbers(seed);
    const pick = <T>(from: readonly T[]) =>
      from[Math.floor(random() * from.length)];
    const pc = computer();
    const pages = PROJECTS.map((project) => pc.open(project));
    const dirs = PROJECTS.map(() => "/m");
    const allowed = new Map<OverlayFile, Set<number>>();
    let x = 0;
    const log: string[] = [];
    const bad: string[] = [];

    /** Runs a write by project `who`, and checks each file that it changed. */
    const watched = (who: number, write: () => void) => {
      const dir = dirs[who];
      const before = pc.disk.read(dir);
      write();
      const after = pc.disk.read(dir);
      for (const file of before)
        if (!after.includes(file) && !allowed.get(file)?.has(who))
          bad.push(`${log.join(", ")}: lost ${dir}/${file.key}`);
      for (const file of after)
        if (!before.includes(file)) allowed.set(file, new Set([who]));
    };
    const agreed = (who: number, key: string) => {
      const file = pc.disk.read(dirs[who]).find((one) => one.key === key);
      if (file) allowed.set(file, (allowed.get(file) ?? new Set()).add(who));
      return !!file;
    };

    for (let step = 0; step < 40; step++) {
      const who = random() < 0.7 ? 0 : 1;
      const page = pages[who];
      const dir = dirs[who];
      const mine = (page.doc.overlays ?? []).map((one) => one.key);
      const key = pick(KEYS);
      const what = pick([
        ...["compile", "compile", "compile", "undo", "undo", "redo"],
        ...["add", "rename", "delete", "take", "replace"],
        ...["folder", "restart", "outside"],
      ]);
      log.push(`${PROJECTS[who]} ${what} ${key}`);
      if (what === "compile") watched(who, page.compile);
      else if (what === "undo") page.undo();
      else if (what === "redo") page.redo();
      else if (what === "restart") pages[who] = page.restart();
      else if (what === "delete" && mine.includes(key)) page.remove(key);
      else if (what === "folder") {
        dirs[who] = pick(FOLDERS);
        page.outDir = dirs[who];
      } else if (what === "outside")
        pc.disk.put(dir, foreign(key, ++x, random() < 0.8));
      else if (what === "take" && agreed(who, key)) page.take(key);
      else if (what === "replace" && page.inWay().includes(key)) {
        agreed(who, key);
        watched(who, () => page.replace(key));
      } else if (!mine.includes(key) && (what === "add" || what === "rename")) {
        const from = what === "rename" ? pick(mine) : undefined;
        if (what === "rename" && from === undefined) continue;
        const file = page.asks(key, from);
        if (file && random() < 0.5) continue;
        if (file?.own) {
          agreed(who, key);
          page.agree(key);
        }
        if (from === undefined) page.add(key, ++x);
        else page.rename(from, key);
      }
    }
    return bad;
  }

  it("changes only files that the project wrote or was given", () => {
    const bad = Array.from({ length: 3000 }, (_, seed) => run(seed)).flat();
    expect(bad.slice(0, 3)).toEqual([]);
  });

  it("never takes the points of a file out of the map without a delete", () => {
    const pc = computer();
    const steps: ((
      page: ReturnType<typeof pc.open>,
    ) => typeof page | undefined)[] = [
      (page) => page.compile() && undefined,
      (page) => page.undo() ?? undefined,
      (page) => page.redo() ?? undefined,
      (page) => page.restart(),
      (page) => {
        const [key] = page.offers();
        if (key) page.take(key);
        return undefined;
      },
      (page) => {
        const from = page.doc.overlays?.[0]?.key;
        const to = from === "oil" ? "gas" : "oil";
        if (from && !page.asks(to, from)) page.rename(from, to);
        return undefined;
      },
    ];
    const bad: string[] = [];
    for (let run = 0; run < steps.length ** 6; run++) {
      pc.forget();
      pc.disk.set("/m", [foreign("oil", 7)]);
      let page = pc.open("/p");
      page.take("oil");
      for (let left = run, n = 0; n < 6; n++) {
        page = steps[left % steps.length](page) ?? page;
        left = Math.floor(left / steps.length);
      }
      page.compile();
      if (!pc.disk.read("/m").some((file) => file.overlay?.points[0].x === 7))
        bad.push(run.toString(steps.length));
    }
    expect(bad).toEqual([]);
  });
});
