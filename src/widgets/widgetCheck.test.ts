/**
 * Checking each widget's address for a newer file (issue #5548): what each
 * answer means for each recorded copy.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerWidgetFile, WidgetCheckAnswer } from "@/content/bindings";
import {
  installSettingsStorage,
  memorySettingsStorage,
} from "@/lib/storedSetting";

const URL = "https://example.com/radar.lua";
const PATH = "LuaUI/Widgets/radar.lua";

const asked: { url: string; etag: string | null }[] = [];
let answer: () => Promise<WidgetCheckAnswer>;
let scanned: PlayerWidgetFile[] = [];
let roots: { path: string; exists: boolean; valid: boolean }[] = [];
const scannedRoots: string[] = [];

vi.mock("@/content/bindings", async () => {
  const actual =
    await vi.importActual<Record<string, unknown>>("@/content/bindings");
  return {
    ...actual,
    contentWidgetCheck: (args: { url: string; etag: string | null }) => {
      asked.push(args);
      return answer();
    },
    contentPlayerWidgets: async ({ writeDir }: { writeDir: string }) => {
      scannedRoots.push(writeDir);
      return {
        caseSensitive: false,
        folders: [],
        files: scanned.filter((f) => f.root === writeDir),
        errors: [],
      };
    },
  };
});
vi.mock("@/content/contentState", () => ({
  loadContentState: async () => ({ roots }),
}));

const { readSources, resetSources, updateSources } = await import(
  "./widgetSources"
);
const { checkWidgetsAtStart, checkWidgetUpdates, readCheck, resetChecks } =
  await import("./widgetCheck");

function file(more: Partial<PlayerWidgetFile> = {}): PlayerWidgetFile {
  return {
    root: "/content",
    caseSensitive: false,
    path: PATH,
    folder: "LuaUI/Widgets",
    nested: false,
    coilbox: false,
    givesOrders: false,
    updateUrl: URL,
    sha256: "aaa",
    info: { name: "Radar" },
    error: null,
    ...more,
  };
}

const record = {
  root: "/content",
  path: PATH,
  url: URL,
  sha256: "aaa",
  etag: '"1"' as string | null,
  autoUpdate: false,
};
const second = { ...record, root: "/second" };

const fetched = (
  sha256: string,
  more: Partial<Extract<WidgetCheckAnswer, { kind: "fetched" }>> = {},
): WidgetCheckAnswer => ({
  kind: "fetched",
  sha256,
  etag: '"2"',
  problem: null,
  ...more,
});
const answers = (a: WidgetCheckAnswer) => {
  answer = async () => a;
};

beforeEach(() => {
  installSettingsStorage(memorySettingsStorage());
  resetSources();
  resetChecks();
  asked.length = 0;
  scannedRoots.length = 0;
  scanned = [];
  roots = [];
  answers({ kind: "notModified" });
});

describe("checking a widget", () => {
  const check = () => checkWidgetUpdates([file()]);

  beforeEach(() => updateSources(() => [record]));

  it("asks with the recorded ETag, and takes a 304 as no update", async () => {
    await check();
    expect(asked).toEqual([{ url: URL, etag: '"1"' }]);
    expect(readCheck(file())).toEqual({ state: "current" });
    expect(readSources()).toEqual([record]);
  });

  it("takes the recorded hash as no update, and keeps the new ETag", async () => {
    answers(fetched("aaa"));
    await check();
    expect(readCheck(file())).toEqual({ state: "current" });
    expect(readSources()).toEqual([{ ...record, etag: '"2"' }]);
  });

  it("forgets the ETag when the same file comes without one", async () => {
    answers(fetched("aaa", { etag: null }));
    await check();
    expect(readSources()).toEqual([{ ...record, etag: null }]);
  });

  it("takes the recorded hash as no update even from a file it could not update to", async () => {
    answers(fetched("aaa", { problem: { kind: "noHeader" } }));
    await check();
    expect(readCheck(file())).toEqual({ state: "current" });
  });

  it("takes another hash as an update, and does not keep its ETag", async () => {
    answers(fetched("bbb"));
    await check();
    expect(readCheck(file())).toEqual({ state: "update" });
    // Kept, the next check would get a 304 and hide the update.
    expect(readSources()).toEqual([record]);
  });

  it.each([
    { kind: "notText" },
    { kind: "noInfo", detail: "unexpected symbol" },
    { kind: "noHeader" },
  ] as const)("fails on a new file with the problem $kind", async (problem) => {
    answers(fetched("bbb", { problem }));
    await check();
    expect(readCheck(file())).toEqual({ state: "failed", problem });
    expect(readSources()).toEqual([record]);
  });

  it.each([
    { kind: "status", status: 404 },
    { kind: "unreachable", detail: "dns error" },
    { kind: "tooLarge" },
  ] as const)("fails when the address gives $kind", async (problem) => {
    answers({ kind: "failed", problem });
    await check();
    expect(readCheck(file())).toEqual({ state: "failed", problem });
    expect(readSources()).toEqual([record]);
  });

  it("fails with the reason when the command itself fails", async () => {
    answer = async () => {
      throw new Error("the command went away");
    };
    await check();
    expect(readCheck(file())).toEqual({
      state: "failed",
      problem: { kind: "unreachable", detail: "the command went away" },
    });
  });

  it("says nothing about a record that changed while it was asking", async () => {
    const added = { ...record, sha256: "ccc", etag: null };
    answer = async () => {
      updateSources(() => [added]);
      return fetched("aaa");
    };
    await check();
    expect(readSources()).toEqual([added]);
    expect(readCheck(file())).toBeNull();
  });

  it("drops an answer once the record moves on", async () => {
    answers(fetched("bbb"));
    await check();
    updateSources(() => [{ ...record, sha256: "bbb" }]);
    expect(readCheck(file())).toBeNull();
  });
});

describe("which widgets are asked about", () => {
  it("asks nothing for a file with no record, or a record with no file", async () => {
    updateSources(() => [second]);
    await checkWidgetUpdates([file()]);
    expect(asked).toEqual([]);
    expect(readCheck(file())).toBeNull();
  });

  it("asks once for copies with one address and ETag, and compares each", async () => {
    updateSources(() => [record, { ...second, sha256: "bbb" }]);
    answers(fetched("bbb"));
    const copies = [file(), file({ root: "/second" })];
    await checkWidgetUpdates(copies);
    expect(asked).toHaveLength(1);
    expect(readCheck(copies[0])).toEqual({ state: "update" });
    expect(readCheck(copies[1])).toEqual({ state: "current" });
    expect(readSources().map((s) => s.etag)).toEqual(['"1"', '"2"']);
  });

  it("asks again for a copy with another ETag", async () => {
    updateSources(() => [record, { ...second, etag: null }]);
    await checkWidgetUpdates([file(), file({ root: "/second" })]);
    expect(asked.map((a) => a.etag)).toEqual(['"1"', null]);
  });

  it("shares a request that is still waiting for its answer", async () => {
    updateSources(() => [record]);
    await Promise.all([
      checkWidgetUpdates([file()]),
      checkWidgetUpdates([file()]),
    ]);
    expect(asked).toHaveLength(1);
    // The next check asks afresh.
    await checkWidgetUpdates([file()]);
    expect(asked).toHaveLength(2);
  });
});

describe("the check at launch", () => {
  it("scans every root that is there and checks what it finds", async () => {
    roots = [
      { path: "/content", exists: true, valid: true },
      { path: "/gone", exists: false, valid: true },
      { path: "/second", exists: true, valid: true },
    ];
    scanned = [file()];
    await checkWidgetsAtStart();
    expect(scannedRoots).toEqual(["/content", "/second"]);
    expect(asked).toEqual([{ url: URL, etag: null }]);
    expect(readCheck(file())).toEqual({ state: "current" });
  });

  it("does nothing with no content root", async () => {
    await checkWidgetsAtStart();
    expect(scannedRoots).toEqual([]);
  });
});
