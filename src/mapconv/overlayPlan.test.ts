import { describe, expect, it } from "vitest";
import type { OverlayFile } from "./bindings";
import { emptyMapDoc, type MapDoc, type PointOverlay } from "./mapDoc";
import {
  addOverlay,
  deleteOverlay,
  overlayId,
  renameOverlay,
  takeOverlay,
} from "./overlayEdits";
import {
  canReplace,
  fileAskedAbout,
  planOverlays,
  unusedFiles,
  withoutUsedAnswers,
} from "./overlayPlan";

type File = OverlayFile & { x: number };
let count = 0;
const uuid = () => `u${++count}`;
/** A file as `overlays.rs` reads it: the digest is of all it holds. */
const file = (
  key: string,
  x: number,
  stamp: OverlayFile["stamp"] = null,
  extra = "",
): File => ({
  key,
  x,
  stamp,
  digest: `sha:${key}|${stamp?.project}|${stamp?.overlay}|${x}|${extra}`,
  overlay: { points: [{ x, z: 0 }] },
  error: null,
});

function computer() {
  const folders = new Map<string, File[]>();
  const read = (dir: string) => folders.get(dir) ?? [];
  const set = (dir: string, files: File[]) => folders.set(dir, files);
  const put = (dir: string, one: File) =>
    set(dir, [...read(dir).filter((f) => f.key !== one.key), one]);

  const open = (start: MapDoc = emptyMapDoc(), id?: string) => {
    let projectId = id;
    let past: MapDoc[] = [];
    let doc = start;
    let future: MapDoc[] = [];
    let dir = "/m";
    const change = (next: MapDoc) => {
      if (next === doc) return;
      past = [...past, doc];
      doc = next;
      future = [];
    };
    const at = (key: string) =>
      (doc.overlays ?? []).findIndex((one) => one.key === key);
    const find = (key: string) => read(dir).find((one) => one.key === key);
    return {
      get doc() {
        return doc;
      },
      get projectId() {
        return projectId;
      },
      get dir() {
        return dir;
      },
      set dir(to: string) {
        dir = to;
      },
      /** `fail` stops the writer after that many files, `race` runs before it. */
      compile(fail = Number.POSITIVE_INFINITY, race = () => {}) {
        projectId ??= uuid();
        const project = projectId;
        const before = read(dir);
        const plan = planOverlays(doc, before, project);
        race();
        // As overlays.rs: new files, then replaced ones, then removals.
        let left = fail;
        let changed = false;
        const order = [
          ...plan.write.filter((one) => one.replaces === null),
          ...plan.write.filter((one) => one.replaces !== null),
        ];
        let failed = false;
        for (const { overlay, replaces } of order) {
          if (left-- <= 0) {
            failed = true;
            break;
          }
          const there = find(overlay.key);
          if (there && there.digest !== replaces) {
            changed = true;
            continue;
          }
          put(
            dir,
            file(overlay.key, overlay.points[0].x, {
              project,
              overlay: overlayId(overlay),
            }),
          );
        }
        if (!failed && !changed)
          for (const { key, digest } of plan.remove)
            set(
              dir,
              read(dir).filter((f) => !(f.key === key && f.digest === digest)),
            );
        doc = withoutUsedAnswers(doc, before, read(dir));
        return [...plan.inWay.keys()].map((i) => doc.overlays?.[i].key);
      },
      undo() {
        const last = past.pop();
        if (!last) return;
        future = [doc, ...future];
        doc = last;
      },
      redo() {
        const [next, ...rest] = future;
        if (!next) return;
        past = [...past, doc];
        doc = next;
        future = rest;
      },
      asks: (key: string, from?: string) =>
        fileAskedAbout(
          doc,
          read(dir),
          projectId,
          key,
          from === undefined ? undefined : at(from),
        ),
      offers: () =>
        unusedFiles(doc, read(dir), projectId).map(({ key }) => key),
      add: (key: string, x: number, over?: string) =>
        change(
          addOverlay(doc, {
            ...{ key, id: uuid(), color: "", kinds: [] },
            points: [{ x, z: 0, rot: 0 }],
            ...(over && { over }),
          }),
        ),
      edit(key: string, x: number) {
        const index = at(key);
        change({
          ...doc,
          overlays: doc.overlays?.map((one, i) =>
            i === index ? { ...one, points: [{ x, z: 0, rot: 0 }] } : one,
          ),
        });
      },
      agree(key: string, digest: string) {
        const index = at(key);
        change({
          ...doc,
          overlays: doc.overlays?.map((one, i) =>
            i === index ? { ...one, over: digest } : one,
          ),
        });
      },
      rename: (from: string, to: string, over?: string) =>
        change(renameOverlay(doc, at(from), to, over)),
      remove: (key: string) => change(deleteOverlay(doc, at(key))),
      take(key: string) {
        const there = find(key);
        if (!there || there.digest === null) throw new Error(key);
        const read_: PointOverlay = {
          ...{ key, id: uuid(), color: "", kinds: [] },
          points: [{ x: there.x, z: 0, rot: 0 }],
          ...(there.stamp && { from: there.digest }),
        };
        change(
          at(key) < 0
            ? addOverlay(doc, read_)
            : takeOverlay(doc, at(key), read_),
        );
      },
      restart() {
        const next = open(JSON.parse(JSON.stringify(doc)), projectId);
        next.dir = dir;
        return next;
      },
    };
  };
  const xs = (dir = "/m") =>
    Object.fromEntries(read(dir).map(({ key, x }) => [key, x]));
  return { open, read, put, set, xs };
}
const other = (key: string, x: number) =>
  file(key, x, { project: "theirs", overlay: `t-${key}` });

describe("each finding of the review", () => {
  it("1 a lost project file", () => {
    const pc = computer();
    const a = pc.open();
    a.add("oil", 1);
    a.compile();
    const b = pc.open();
    b.compile();
    expect(pc.xs()).toEqual({ oil: 1 });
    expect(b.offers()).toEqual(["oil"]);
    // An older copy of the same project.
    const old = pc.open(emptyMapDoc(), a.projectId);
    old.compile();
    expect(pc.xs()).toEqual({ oil: 1 });
  });
  it("2 a file changed by hand", () => {
    const pc = computer();
    const a = pc.open();
    a.add("oil", 1);
    a.compile();
    pc.put("/m", file("oil", 1, null, "a comment"));
    a.edit("oil", 2);
    expect(a.compile()).toEqual(["oil"]);
    a.remove("oil");
    a.compile();
    expect(pc.xs()).toEqual({ oil: 1 });
  });
  it("3 a write that fails after a rename, and a file that changes", () => {
    for (const how of ["fail", "race"]) {
      const pc = computer();
      pc.put("/m", other("oil", 7));
      const a = pc.open();
      a.take("oil");
      a.rename("oil", "gas");
      if (how === "fail") a.compile(0);
      else a.compile(undefined, () => pc.put("/m", other("gas", 9)));
      expect(pc.xs().oil).toBe(7);
      a.undo();
      a.undo();
      a.compile();
      expect(pc.xs().oil).toBe(7);
    }
  });
  it("5 a yes that was undone, and one that was used", () => {
    const pc = computer();
    pc.put("/b", other("oil", 7));
    const a = pc.open();
    a.dir = "/b";
    a.add("oil", 1, a.asks("oil")?.digest ?? undefined);
    a.undo();
    a.dir = "/m";
    a.add("oil", 2);
    a.dir = "/b";
    expect(a.compile()).toEqual(["oil"]);
    a.agree("oil", pc.read("/b")[0].digest ?? "");
    expect(a.compile()).toEqual([]);
    expect(pc.xs("/b")).toEqual({ oil: 2 });
    pc.put("/b", other("oil", 7));
    expect(a.compile()).toEqual(["oil"]);
  });
  it("another project's file whose overlay has the same id", () => {
    const theirs = file("oil", 7, { project: "theirs", overlay: "oil" });
    const kept = { key: "oil", color: "", kinds: [] };
    const doc: MapDoc = {
      ...emptyMapDoc(),
      overlays: [{ ...kept, points: [{ x: 1, z: 0, rot: 0 }] }],
    };
    for (const project of ["p", undefined])
      expect(planOverlays(doc, [theirs], project).inWay.size).toBe(1);
    const gone = { ...emptyMapDoc(), deletedOverlays: ["oil"] };
    expect(planOverlays(gone, [theirs], "p").remove).toEqual([]);
  });
  it("5 a yes to a file that has changed since", () => {
    const pc = computer();
    pc.put("/m", other("oil", 7));
    const a = pc.open();
    a.add("oil", 1, a.asks("oil")?.digest ?? undefined);
    pc.put("/m", other("oil", 8));
    expect(a.compile()).toEqual(["oil"]);
    expect(pc.xs()).toEqual({ oil: 8 });
  });
  it("6 two names that differ in case", () => {
    const files = [
      file("Oil", 5, { project: "p", overlay: "oil" }),
      other("oil", 7),
    ];
    const doc: MapDoc = {
      ...emptyMapDoc(),
      overlays: [
        {
          ...{ key: "oil", color: "", kinds: [] },
          points: [{ x: 1, z: 0, rot: 0 }],
          over: files[1].digest ?? "",
        },
      ],
    };
    const plan = planOverlays(doc, files, "p");
    expect([plan.write, plan.remove, plan.inWay.size]).toEqual([[], [], 1]);
    expect(files.map((one) => canReplace(one, files))).toEqual([false, false]);
    expect(canReplace(files[1], [files[1]])).toBe(true);
    const unread = { ...files[1], digest: null };
    expect(canReplace(unread, [unread])).toBe(false);
    expect(planOverlays(doc, [unread], "p").inWay.size).toBe(1);
  });
});

describe("what goes and what stays", () => {
  it("own files", () => {
    const pc = computer();
    let a = pc.open();
    a.add("oil", 1);
    for (const dir of ["/m", "/b"]) {
      a.dir = dir;
      expect(a.compile()).toEqual([]);
      expect(a.compile()).toEqual([]);
    }
    a = a.restart();
    a.rename("oil", "gas");
    expect(a.asks("oil")).toBeUndefined();
    a.add("oil", 2);
    expect(a.compile()).toEqual([]);
    expect(pc.xs("/b")).toEqual({ gas: 1, oil: 2 });
    a.remove("oil");
    a.remove("gas");
    a = a.restart();
    a.compile();
    a.dir = "/m";
    a.compile();
    expect([pc.xs(), pc.xs("/b")]).toEqual([{}, {}]);
  });
  it("two keys that change places", () => {
    const pc = computer();
    const a = pc.open();
    a.add("oil", 1);
    a.add("gas", 2);
    a.compile();
    a.rename("oil", "tmp");
    a.rename("gas", "oil");
    a.rename("tmp", "gas");
    expect(a.compile()).toEqual([]);
    expect(pc.xs()).toEqual({ oil: 2, gas: 1 });
  });
  it("points taken in", () => {
    const pc = computer();
    pc.put("/m", other("oil", 7));
    const a = pc.open();
    a.take("oil");
    a.rename("oil", "gas");
    a.compile();
    expect(pc.xs()).toEqual({ gas: 7 });
    a.undo();
    a.compile();
    expect(pc.xs()).toEqual({ oil: 7 });
    a.undo();
    a.compile();
    expect(pc.xs()).toEqual({ oil: 7 });
    expect(a.offers()).toEqual(["oil"]);
    a.redo();
    a.redo();
    a.compile();
    expect(pc.xs()).toEqual({ gas: 7 });
    a.remove("gas");
    a.compile();
    expect(pc.xs()).toEqual({});
  });
  it("a renamed overlay whose new file is in the way", () => {
    const pc = computer();
    pc.put("/m", other("oil", 7));
    const a = pc.open();
    a.take("oil");
    a.rename("oil", "gas");
    pc.put("/m", other("gas", 8));
    expect(a.compile()).toEqual(["gas"]);
    expect(pc.xs()).toEqual({ oil: 7, gas: 8 });
  });
  it("an overlay saved with no id", () => {
    const pc = computer();
    const start = {
      ...emptyMapDoc(),
      overlays: [
        {
          ...{ key: "oil", color: "", kinds: [] },
          points: [{ x: 1, z: 0, rot: 0 }],
        },
      ],
    };
    const a = pc.open(start);
    a.compile();
    expect(pc.open(start, a.projectId).compile()).toEqual([]);
    a.rename("oil", "gas");
    a.compile();
    expect(pc.xs()).toEqual({ gas: 1 });
  });
});

function numbers(seed: number) {
  let at = seed;
  return () => {
    at = (at + 0x6d2b79f5) | 0;
    let n = Math.imul(at ^ (at >>> 15), 1 | at);
    n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n;
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}

it("any order of steps", () => {
  const bad: string[] = [];
  const seen = { lost: 0, writes: 0 };
  for (let seed = 0; seed < 1500; seed++) {
    const random = numbers(seed);
    const pick = <T>(from: readonly T[]) =>
      from[Math.floor(random() * from.length)];
    const pc = computer();
    const pages = [pc.open(), pc.open()];
    // Who wrote each file, and who said yes to it, apart from what the files say.
    const wrote = new Map<File, string | undefined>();
    const yes = new Map<string, Set<string>>();
    const log: string[] = [];
    let x = 0;
    for (let step = 0; step < 40; step++) {
      const who = random() < 0.7 ? 0 : 1;
      const page = pages[who];
      const { dir } = page;
      const mine = (page.doc.overlays ?? []).map((one) => one.key);
      const key = pick(["oil", "gas", "tar"]);
      const there = pc.read(dir).find((one) => one.key === key);
      const what = pick([
        ...["compile", "compile", "compile", "fail", "race"],
        ...["undo", "undo", "redo", "add", "rename", "delete", "take"],
        ...["agree", "edit", "folder", "restart", "outside", "lost"],
      ]);
      log.push(`${who} ${what} ${key} ${dir}`);
      const say = () => {
        if (!there) return;
        // By digest: the same bytes are the same file, wherever they are.
        const set = yes.get(there.digest ?? "") ?? new Set();
        yes.set(there.digest ?? "", set.add(`${who}`));
      };
      if (what === "compile" || what === "fail" || what === "race") {
        let before = pc.read(dir);
        page.compile(
          what === "fail" ? Math.floor(random() * 3) : undefined,
          () => {
            if (what === "race") pc.put(dir, file(key, ++x));
            before = pc.read(dir);
          },
        );
        seen.writes++;
        const after = pc.read(dir);
        for (const f of before)
          if (!after.includes(f)) {
            seen.lost++;
            const ok =
              (wrote.has(f) && wrote.get(f) === page.projectId) ||
              yes.get(f.digest ?? "")?.has(`${who}`);
            if (!ok) bad.push(`${seed}: ${log.join(", ")} LOST ${f.digest}`);
          }
        for (const f of after)
          if (!before.includes(f)) wrote.set(f, page.projectId);
      } else if (what === "undo") page.undo();
      else if (what === "redo") page.redo();
      else if (what === "restart") pages[who] = page.restart();
      else if (what === "lost") {
        pages[who] = pc.open();
        pages[who].dir = dir;
      } else if (what === "delete" && mine.includes(key)) page.remove(key);
      else if (what === "edit" && mine.includes(key)) page.edit(key, ++x);
      else if (what === "folder") page.dir = pick(["/m", "/b"]);
      else if (what === "outside")
        pc.put(
          dir,
          there && random() < 0.5
            ? file(key, there.x, null, `edit${++x}`)
            : other(key, ++x),
        );
      else if (what === "take" && there) {
        say();
        page.take(key);
      } else if (what === "agree" && mine.includes(key) && there?.digest) {
        say();
        page.agree(key, there.digest);
      } else if (!mine.includes(key) && (what === "add" || what === "rename")) {
        const from = what === "rename" ? pick(mine) : undefined;
        if (what === "rename" && from === undefined) continue;
        const asked = page.asks(key, from);
        if (asked && random() < 0.5) continue;
        if (asked) say();
        const over = asked?.digest ?? undefined;
        if (from === undefined) page.add(key, ++x, over);
        else page.rename(from, key, over);
      }
    }
  }
  expect(bad.slice(0, 2)).toEqual([]);
  expect(seen.lost).toBeGreaterThan(500);
});

it("an undo never takes a file's points out of the map", () => {
  const bad: string[] = [];
  const steps = 7;
  for (let run = 0; run < steps ** 5; run++) {
    const pc = computer();
    pc.put("/m", other("oil", 7));
    let page = pc.open();
    page.take("oil");
    for (let left = run, n = 0; n < 5; n++, left = Math.floor(left / steps)) {
      const step = left % steps;
      if (step === 0) page.compile();
      else if (step === 1) page.undo();
      else if (step === 2) page.redo();
      else if (step === 3) page = page.restart();
      else if (step === 4) page.compile(0);
      else if (step === 5) {
        const [key] = page.offers();
        if (key) page.take(key);
      } else {
        const from = page.doc.overlays?.[0]?.key;
        const to = from === "oil" ? "gas" : "oil";
        if (from && !page.asks(to, from)) page.rename(from, to);
      }
    }
    page.compile();
    if (!pc.read("/m").some((f) => f.x === 7)) bad.push(run.toString(steps));
  }
  expect(bad.slice(0, 5)).toEqual([]);
});
