// @vitest-environment happy-dom
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const { installed } = vi.hoisted(() => ({ installed: { current: true } }));

vi.mock("../downloads/bindings", () => ({
  dlRepos: vi.fn(async () => ({
    repos: [{ name: "ba", url: "https://master.test/ba" }],
    ageSecs: 0,
    stale: false,
  })),
  dlVersions: vi.fn(async () => ({
    versions: [
      {
        tag: "ba:stable",
        md5: "aaa",
        name: "BA 1",
        depends: [],
        kind: "release",
        installed: installed.current,
      },
    ],
    ageSecs: 0,
    stale: false,
  })),
}));
vi.mock("../downloads/config", () => ({
  useDownloadsConfig: () => [
    { rapidRepos: [{ name: "Master", url: "https://master.test" }] },
  ],
  useWriteRootPath: () => "/data",
}));

import { useGameRapidVersions } from "./useGameRapidVersions";

afterEach(cleanup);

it("reads what is installed again when the scan changes, keeping the list meanwhile", async () => {
  const seen: number[] = [];
  const { result, rerender } = renderHook(
    ({ scan }) => {
      const r = useGameRapidVersions(["ba"], scan);
      seen.push(r.repos.length);
      return r;
    },
    { initialProps: { scan: {} } },
  );
  await waitFor(() =>
    expect(result.current.repos[0]?.versions[0].installed).toBe(true),
  );

  const from = seen.length;
  installed.current = false;
  rerender({ scan: {} });
  await waitFor(() =>
    expect(result.current.repos[0].versions[0].installed).toBe(false),
  );
  expect(seen.slice(from).every((n) => n === 1)).toBe(true);
});
