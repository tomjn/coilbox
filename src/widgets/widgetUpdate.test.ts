/**
 * Updating a widget from its address (issue #5549): which copies are sent to be
 * written, and what their records say afterwards. What is written, and when the
 * player has to agree first, is tested with `content_widget_update` in Rust.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  PlayerWidgetFile,
  WidgetUpdateCopy,
  WidgetUpdateOutcome,
} from "@/content/bindings";
import {
  installSettingsStorage,
  memorySettingsStorage,
  readStoredSetting,
} from "@/lib/storedSetting";

type Sent = {
  url: string;
  copies: WidgetUpdateCopy[];
  acceptEdited: boolean;
  acceptOrders: boolean;
};

const sent: Sent[] = [];
let answer: () => Promise<WidgetUpdateOutcome>;
let scanned: PlayerWidgetFile[] = [];

vi.mock("@/content/bindings", async () => {
  const actual =
    await vi.importActual<Record<string, unknown>>("@/content/bindings");
  return {
    ...actual,
    contentWidgetUpdate: (args: Sent) => {
      sent.push(args);
      return answer();
    },
    contentPlayerWidgets: async () => ({
      caseSensitive: false,
      folders: [],
      files: scanned,
      errors: [],
    }),
  };
});

const {
  isEdited,
  readSources,
  resetSources,
  updateSources,
  updateWidgetFiles,
  WIDGET_SOURCES_KEY,
} = await import("./widgetSources");
const { scanWidgetRoots } = await import("./widgetRoots");

const URL = "https://example.com/radar.lua";
const MOVED = "https://example.org/radar.lua";
const PATH = "LuaUI/Widgets/radar.lua";

const record = {
  root: "/content",
  path: PATH,
  url: URL,
  sha256: "aaa",
  etag: '"1"',
  autoUpdate: true,
};
const second = { ...record, root: "/second", sha256: "old" };
const other = {
  ...record,
  path: "LuaUI/Widgets/other.lua",
  url: "https://example.com/other.lua",
};

const ref = ({ root, path }: { root: string; path: string }) => ({
  root,
  path,
});

const updated = (
  more: Partial<Extract<WidgetUpdateOutcome, { kind: "updated" }>> = {},
): WidgetUpdateOutcome => ({
  kind: "updated",
  sha256: "bbb",
  etag: '"2"',
  updateUrl: URL,
  copies: [ref(record)],
  backups: ["/data/widget-backups/1-radar"],
  ...more,
});

const answers = (outcome: WidgetUpdateOutcome) => {
  answer = async () => outcome;
};

beforeEach(() => {
  installSettingsStorage(memorySettingsStorage());
  resetSources();
  sent.length = 0;
  scanned = [];
  answers(updated());
});

describe("updateWidgetFiles", () => {
  it("sends every scanned copy recorded from the address, accepting nothing", async () => {
    const unscanned = { ...record, root: "/unplugged" };
    updateSources(() => [record, second, unscanned, other]);
    await updateWidgetFiles(URL, [record, second, other]);
    expect(sent).toEqual([
      {
        url: URL,
        copies: [
          { root: "/content", path: PATH, sha256: "aaa" },
          { root: "/second", path: PATH, sha256: "old" },
        ],
        acceptEdited: false,
        acceptOrders: false,
      },
    ]);
  });

  it("passes on what was accepted", async () => {
    updateSources(() => [record]);
    await updateWidgetFiles(URL, [record], { edited: true, orders: false });
    expect(sent[0]).toMatchObject({ acceptEdited: true, acceptOrders: false });
  });

  it("records the new hash and ETag on each copy written", async () => {
    updateSources(() => [record, second, other]);
    answers(updated({ copies: [ref(record), ref(second)] }));
    await updateWidgetFiles(URL, [record, second]);
    const now = { sha256: "bbb", etag: '"2"' };
    expect(readSources()).toEqual([
      { ...record, ...now },
      { ...second, ...now },
      other,
    ]);
    expect(readStoredSetting(WIDGET_SOURCES_KEY, [])).toEqual(readSources());
  });

  it("leaves a copy the answer does not name as it was", async () => {
    updateSources(() => [record, second]);
    await updateWidgetFiles(URL, [record, second]);
    expect(readSources()[1]).toEqual(second);
  });

  it("follows a moved address, without the old address's ETag", async () => {
    updateSources(() => [record]);
    answers(updated({ updateUrl: MOVED }));
    await updateWidgetFiles(URL, [record]);
    const moved = { ...record, url: MOVED, sha256: "bbb", etag: null };
    expect(readSources()).toEqual([moved]);
    // The next scan reads the new header and finds nothing to start again.
    scanned = [
      {
        ...ref(record),
        caseSensitive: false,
        folder: "LuaUI/Widgets",
        nested: false,
        coilbox: false,
        givesOrders: false,
        updateUrl: MOVED,
        sha256: "bbb",
        info: { name: "Radar" },
        error: null,
      },
    ];
    await scanWidgetRoots(["/content"]);
    expect(readSources()).toEqual([moved]);
  });

  it("keeps the switch when a scan reads the new file before the answer arrives", async () => {
    updateSources(() => [record]);
    answer = async () => {
      // What `noteScanned` makes of a header naming another address.
      updateSources(() => [
        {
          ...record,
          url: MOVED,
          sha256: "bbb",
          etag: null,
          autoUpdate: false,
        },
      ]);
      return updated({ updateUrl: MOVED });
    };
    await updateWidgetFiles(URL, [record]);
    expect(readSources()[0].autoUpdate).toBe(true);
  });

  it("forgets when auto-update last wrote the file, once a press writes it", async () => {
    updateSources(() => [{ ...record, autoUpdatedAt: 1 }]);
    await updateWidgetFiles(URL, [record]);
    expect(readSources()[0]).not.toHaveProperty("autoUpdatedAt");
  });

  it("does not bring back a record dropped while it was updating", async () => {
    updateSources(() => [record]);
    answer = async () => {
      updateSources(() => []);
      return updated();
    };
    await updateWidgetFiles(URL, [record]);
    expect(readSources()).toEqual([]);
  });

  it.each([
    { kind: "confirm", edited: [ref(record)], startsOrders: [] },
    { kind: "failed", problem: { kind: "tooLarge" } },
  ] as const)("changes no record on $kind", async (outcome) => {
    updateSources(() => [record]);
    answers(outcome as WidgetUpdateOutcome);
    await expect(updateWidgetFiles(URL, [record])).resolves.toEqual(outcome);
    expect(readSources()).toEqual([record]);
  });

  it("asks one at a time for an address, with the records as the first left them", async () => {
    updateSources(() => [record]);
    let finish = () => {};
    answer = () =>
      new Promise((resolve) => {
        finish = () => resolve(updated());
      });
    const first = updateWidgetFiles(URL, [record]);
    const next = updateWidgetFiles(URL, [record]);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    finish();
    await first;
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1].copies[0].sha256).toBe("bbb");
    finish();
    await next;
  });

  it("still asks after an update that threw", async () => {
    updateSources(() => [record]);
    answer = async () => {
      throw new Error("disk full");
    };
    await expect(updateWidgetFiles(URL, [record])).rejects.toThrow("disk full");
    answers(updated());
    await expect(updateWidgetFiles(URL, [record])).resolves.toMatchObject({
      kind: "updated",
    });
  });
});

describe("isEdited", () => {
  it("is whether the file on disk differs from what was recorded", () => {
    expect(isEdited(record, { sha256: "aaa" })).toBe(false);
    expect(isEdited(record, { sha256: "mine" })).toBe(true);
    // A file that could not be read says nothing.
    expect(isEdited(record, { sha256: null })).toBe(false);
    expect(isEdited(undefined, { sha256: "mine" })).toBe(false);
  });
});
