import { describe, expect, it } from "vitest";
import { engineForSave } from "./saveEngine";

const engine = (executable: string, version: string, syncVersion?: string) => ({
  executable,
  version,
  ...(syncVersion && { syncVersion }),
});

const roots = [
  {
    path: "/a",
    engines: [
      engine("/a/e1/spring", "2026.08.01"),
      engine("/a/e2/spring", "2026.11.08"),
    ],
  },
  { path: "/b", engines: [engine("/b/e1/spring", "2027.01.01")] },
  { path: "/empty", engines: [] },
];

describe("engineForSave", () => {
  it("uses the preferred engine when it lives in the save's folder", () => {
    const preferred = { executable: "/a/e1/spring", dataDir: "/a" };
    expect(engineForSave("/a", preferred, roots)).toBe(preferred);
  });

  it("does not use the preferred engine of another folder", () => {
    const preferred = { executable: "/b/e1/spring", dataDir: "/b" };
    expect(engineForSave("/a", preferred, roots)).toEqual({
      executable: "/a/e2/spring",
      dataDir: "/a",
    });
  });

  it("uses the folder's newest engine by the version it reported", () => {
    const withSync = [
      {
        path: "/a",
        engines: [
          engine("/a/old/spring", "2026.11.08", "2026.01.01"),
          engine("/a/new/spring", "2026.01.01", "2026.11.08"),
        ],
      },
    ];
    expect(engineForSave("/a", null, withSync)?.executable).toBe(
      "/a/new/spring",
    );
  });

  it("finds nothing when the folder has no engine, or is not a content folder", () => {
    expect(engineForSave("/empty", null, roots)).toBeNull();
    expect(engineForSave("/nowhere", null, roots)).toBeNull();
  });
});
