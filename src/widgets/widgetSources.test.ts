/**
 * Where each widget came from (issue #5547): the records made when a widget with
 * an `@updateURL` header is added, or found by a scan.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayerWidgetFile, WidgetAddOutcome } from "@/content/bindings";
import {
  installSettingsStorage,
  memorySettingsStorage,
  readStoredSetting,
} from "@/lib/storedSetting";

let outcome: WidgetAddOutcome;
let scanned: PlayerWidgetFile[] = [];
/** Runs while a scan is being read. */
let duringScan = () => {};

vi.mock("@/content/bindings", async () => {
  const actual =
    await vi.importActual<Record<string, unknown>>("@/content/bindings");
  return {
    ...actual,
    contentWidgetAdd: async () => outcome,
    contentPlayerWidgets: async () => {
      duringScan();
      return {
        caseSensitive: false,
        folders: [],
        files: scanned,
        errors: [],
      };
    },
  };
});

const {
  addWidgetFiles,
  dropSources,
  readSources,
  resetSources,
  updateSources,
  WIDGET_SOURCES_KEY,
} = await import("./widgetSources");
const { scanWidgetRoots } = await import("./widgetRoots");

const URL = "https://example.com/radar.lua";
const PATH = "LuaUI/Widgets/radar.lua";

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
  etag: null,
  autoUpdate: false,
};

beforeEach(() => {
  installSettingsStorage(memorySettingsStorage());
  resetSources();
  scanned = [];
  duringScan = () => {};
});

describe("a scan", () => {
  const scan = () => scanWidgetRoots(["/content"]);

  it("records a file with a header and no record, as it is", async () => {
    scanned = [file()];
    await scan();
    expect(readSources()).toEqual([record]);
    expect(readStoredSetting(WIDGET_SOURCES_KEY, [])).toEqual([record]);
  });

  it("records no file without a header", async () => {
    scanned = [file({ updateUrl: null })];
    await scan();
    expect(readSources()).toEqual([]);
  });

  it("keeps one record for each root and path", async () => {
    scanned = [file(), file({ root: "/second" })];
    await scan();
    await scan();
    expect(readSources()).toEqual([record, { ...record, root: "/second" }]);
  });

  it("keeps the recorded hash, ETag and switch when the file has changed", async () => {
    const kept = { ...record, etag: '"1"', autoUpdate: true };
    updateSources(() => [kept]);
    scanned = [file({ sha256: "edited" })];
    await scan();
    expect(readSources()).toEqual([kept]);
  });

  it("starts the record again when the header names another address", async () => {
    updateSources(() => [{ ...record, etag: '"1"', autoUpdate: true }]);
    const moved = "https://example.com/moved.lua";
    scanned = [file({ updateUrl: moved, sha256: "bbb" })];
    await scan();
    expect(readSources()).toEqual([{ ...record, url: moved, sha256: "bbb" }]);
  });

  it("drops the record of a file whose header is gone", async () => {
    updateSources(() => [record]);
    scanned = [file({ updateUrl: null })];
    await scan();
    expect(readSources()).toEqual([]);
  });

  it("keeps the record of a file that could not be read, or was not listed", async () => {
    const other = { ...record, path: "LuaUI/Widgets/other.lua" };
    updateSources(() => [record, other]);
    scanned = [file({ updateUrl: null, sha256: null })];
    await scan();
    expect(readSources()).toEqual([record, other]);
  });

  it("records nothing when a record changed while it was reading", async () => {
    updateSources(() => [record]);
    scanned = [file()];
    duringScan = () => updateSources((s) => dropSources(s, "/content", [PATH]));
    await scan();
    expect(readSources()).toEqual([]);
  });

  it("still records when only an ETag changed while it was reading", async () => {
    const other = { ...record, path: "LuaUI/Widgets/other.lua" };
    updateSources(() => [other]);
    scanned = [file()];
    duringScan = () => updateSources(() => [{ ...other, etag: '"2"' }]);
    await scan();
    expect(readSources()).toEqual([{ ...other, etag: '"2"' }, record]);
  });
});

describe("addWidgetFiles", () => {
  const add = () =>
    addWidgetFiles({
      writeDir: "/content",
      source: "/downloads/radar.lua",
      folders: ["LuaUI/Widgets"],
      replace: true,
    });
  const added = (
    written: { path: string; updateUrl: string | null; sha256: string }[],
    removed: string[] = [],
  ): WidgetAddOutcome => ({
    kind: "added",
    folders: ["LuaUI/Widgets"],
    widgets: [],
    written,
    removed,
    backup: null,
  });

  it("records each file it wrote that carries a header", async () => {
    outcome = added([
      { path: PATH, updateUrl: URL, sha256: "aaa" },
      { path: "LuaUI/Widgets/plain.lua", updateUrl: null, sha256: "ccc" },
    ]);
    await expect(add()).resolves.toBe(outcome);
    expect(readSources()).toEqual([record]);
  });

  it("takes the new hash, forgets the ETag and keeps the switch", async () => {
    updateSources(() => [{ ...record, etag: '"1"', autoUpdate: true }]);
    outcome = added([{ path: PATH, updateUrl: URL, sha256: "bbb" }]);
    await add();
    expect(readSources()).toEqual([
      { ...record, sha256: "bbb", autoUpdate: true },
    ]);
  });

  it("turns the switch off when the new file names another address", async () => {
    updateSources(() => [{ ...record, autoUpdate: true }]);
    const url = "https://example.com/other.lua";
    outcome = added([{ path: PATH, updateUrl: url, sha256: "bbb" }]);
    await add();
    expect(readSources()).toEqual([{ ...record, url, sha256: "bbb" }]);
  });

  it("drops the records of files replaced without a header, or removed", async () => {
    const gone = { ...record, path: "LuaUI/Widgets/old.lua" };
    const elsewhere = { ...record, root: "/second" };
    updateSources(() => [record, gone, elsewhere]);
    outcome = added(
      [{ path: PATH, updateUrl: null, sha256: "bbb" }],
      [gone.path],
    );
    await add();
    expect(readSources()).toEqual([elsewhere]);
  });

  it("records nothing when the add stops on a conflict", async () => {
    outcome = { kind: "conflicts", conflicts: [] };
    await add();
    expect(readSources()).toEqual([]);
  });
});
