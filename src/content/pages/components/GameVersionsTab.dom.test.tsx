// @vitest-environment happy-dom
/**
 * Issue #4580: the Versions tab lists every named rapid tag and GitHub release
 * archive, marks the installed one and folds the commit snapshots.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BA_GAME, BA_RAPID, SF_GAME } from "../../fixtures/gamePage";
import { LIBRARY_GAMES_INPUT } from "../../fixtures/libraryGames";
import { gameVersionRows } from "../../gameVersionRows";
import { buildLibrary } from "../../library";

vi.mock("./DeleteArchiveButton", () => ({
  DeleteArchiveButton: ({ name }: { name: string }) => (
    <button type="button">Remove {name}</button>
  ),
}));

const { dlRapidDates } = vi.hoisted(() => ({
  dlRapidDates: vi.fn(async () => ({ dates: {} as Record<string, string> })),
}));
vi.mock("../../../downloads/bindings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../downloads/bindings")>()),
  dlRapidDates,
}));

import { GameVersionsTab } from "./GameVersionsTab";

afterEach(cleanup);

function renderTab(
  table: ReturnType<typeof gameVersionRows>,
  state: { loading?: boolean; errors?: string[] } = {},
) {
  const onInstall = vi.fn();
  render(
    <GameVersionsTab
      table={table}
      indexAge="Rapid index refreshed 3 min ago from repos.springrts.com"
      loading={state.loading ?? false}
      errors={state.errors ?? []}
      canInstall
      statusOf={() => null}
      onInstall={onInstall}
      onRemoved={() => {}}
    />,
  );
  return { onInstall };
}

/** The version and fold rows, without the column and group headings. */
const bodyRows = () =>
  screen
    .getAllByRole("row")
    .filter((row) => within(row).queryAllByRole("cell").length > 0);
const groups = () =>
  screen.queryAllByRole("rowheader").map((h) => h.textContent);

describe("Versions tab", () => {
  it("renders rapid tags with the installed one marked and the snapshots folded", () => {
    const { onInstall } = renderTab(
      gameVersionRows(BA_GAME, BA_RAPID, "/data"),
    );
    const rows = bodyRows();
    // Three named tags, then the fold row.
    expect(rows).toHaveLength(4);

    const stable = rows[0];
    expect(within(stable).getByText("ba:stable")).toBeTruthy();
    expect(within(stable).getByLabelText("Installed")).toBeTruthy();
    expect(within(stable).getByText("installed · branch")).toBeTruthy();
    expect(within(stable).getByText("7c02…118a")).toBeTruthy();
    expect(
      within(stable).getByText("Needs rapid://ba-chobby:stable"),
    ).toBeTruthy();
    expect(
      within(stable).getByRole("button", { name: "Remove ba-v15.9.8.sdz" }),
    ).toBeTruthy();

    expect(within(rows[1]).getByText("branch")).toBeTruthy();
    expect(within(rows[2]).getByText("release")).toBeTruthy();
    expect(within(rows[2]).getByText("V15.9.9")).toBeTruthy();
    expect(within(rows[1]).queryByLabelText("Installed")).toBeNull();

    fireEvent.click(within(rows[2]).getByRole("button", { name: "Install" }));
    expect(onInstall.mock.calls[0][0].request).toEqual({
      kind: "rapid",
      label: "Balanced Annihilation V15.9.9",
      args: {
        tag: "ba:15.9.9",
        masterUrl: "https://repos.springrts.com",
        writePath: "/data",
      },
    });

    expect(screen.queryByText("ba:git:111aaaa")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Show 3 commit snapshots" }),
    );
    expect(screen.getByText("ba:git:111aaaa")).toBeTruthy();
    expect(bodyRows()).toHaveLength(7);

    expect(
      screen.getByText(
        "Rapid index refreshed 3 min ago from repos.springrts.com",
      ),
    ).toBeTruthy();
  });

  it("renders GitHub release archives with date and size, and the installed one marked", () => {
    renderTab(gameVersionRows(SF_GAME, [], "/data"));
    const rows = bodyRows();
    expect(rows).toHaveLength(2);
    const [installed, newer] = rows;
    expect(within(newer).getByText("0.1.87")).toBeTruthy();
    expect(within(newer).getByText("splinterfaction/sf")).toBeTruthy();
    expect(within(newer).getByText("release · 200 B")).toBeTruthy();
    expect(within(newer).getByText(/2026/)).toBeTruthy();
    expect(within(newer).getByRole("button", { name: "Install" })).toBeTruthy();
    expect(within(installed).getByLabelText("Installed")).toBeTruthy();
    expect(
      within(installed).getByText("SplinterFaction_0.1.86.sdz"),
    ).toBeTruthy();
    expect(screen.queryByText(/commit snapshots/)).toBeNull();
  });

  it("lists an installed snapshot at the top and leaves it out of the fold", () => {
    const [repo] = BA_RAPID;
    const versions = repo.versions.map((v) => ({
      ...v,
      installed: v.tag === "ba:stable" || v.tag === "ba:git:333cccc",
    }));
    renderTab(gameVersionRows(BA_GAME, [{ ...repo, versions }], "/data"));

    expect(groups()).toEqual(["Installed", "Not installed"]);
    expect(within(bodyRows()[0]).getByText("ba:stable")).toBeTruthy();
    expect(within(bodyRows()[1]).getByText("ba:git:333cccc")).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Show 2 commit snapshots" }),
    );
    expect(screen.getAllByText("ba:git:333cccc")).toHaveLength(1);
  });

  it("lists installed snapshots newest first", () => {
    const [repo] = BA_RAPID;
    const snapshot = (n: number, sha: string) => ({
      ...repo.versions[3],
      tag: `ba:git:${sha}`,
      name: `Balanced Annihilation test-${n}-${sha}`,
      md5: sha,
      installed: true,
    });
    const versions = [snapshot(7, "aaaaaaa"), snapshot(7183, "bbbbbbb")];
    renderTab(
      gameVersionRows(
        { ...BA_GAME, installed: [] },
        [{ ...repo, versions }],
        "/data",
      ),
    );
    expect(within(bodyRows()[0]).getByText("ba:git:bbbbbbb")).toBeTruthy();
    expect(within(bodyRows()[1]).getByText("ba:git:aaaaaaa")).toBeTruthy();
  });

  it("shows when each build was published and shortens a commit hash", async () => {
    const [repo] = BA_RAPID;
    const sha = "40ec00bd220b0b76ed46b21a6a111b6da8f2954d";
    const versions = [
      { ...repo.versions[3], tag: `ba:git:${sha}`, md5: "d1", installed: true },
      { ...repo.versions[4], md5: "d2" },
    ];
    dlRapidDates.mockResolvedValueOnce({
      dates: { d1: "Wed, 30 Dec 2026 12:00:00 GMT" },
    });
    renderTab(gameVersionRows(BA_GAME, [{ ...repo, versions }], "/data"));

    expect(await screen.findByText(/30.*2026|2026.*30/)).toBeTruthy();
    expect(screen.getByText("ba:git:40ec00b").title).toBe(`ba:git:${sha}`);
    // The folded snapshot is not asked about.
    expect(dlRapidDates).toHaveBeenLastCalledWith({
      repoUrl: "https://repos.springrts.com/ba",
      md5s: ["d1"],
    });
  });

  it("lists an installed version when its source could not be read, and says why", () => {
    const reason = "splinterfaction/sf: GitHub is limiting requests";
    renderTab(gameVersionRows({ ...SF_GAME, sources: [] }, [], "/data"), {
      errors: [reason],
    });
    expect(groups()).toEqual(["Installed"]);
    const [row] = bodyRows();
    expect(within(row).getByText("SplinterFaction_0.1.86.sdz")).toBeTruthy();
    expect(screen.getByText(reason)).toBeTruthy();
  });

  it("lists a version the player made, which no source has", () => {
    const { scan } = LIBRARY_GAMES_INPUT;
    const own = {
      name: "SplinterFaction 9.9.9",
      primaryArchive: { name: "SplinterFaction_mine.sdz" },
      dependencyArchives: [],
      info: { shortname: "SF", version: "9.9.9" },
    };
    const { games } = buildLibrary({
      ...LIBRARY_GAMES_INPUT,
      scan: { maps: [], games: [...(scan?.games ?? []), own] },
    });
    const sf = games.find((g) => g.id === "sf");
    if (!sf) throw new Error("no record for sf");
    renderTab(gameVersionRows(sf, [], "/data"));
    const row = screen.getByText("9.9.9").closest("tr");
    expect(row?.textContent).toContain("SplinterFaction_mine.sdz");
    expect(row?.dataset.installed).toBe("true");
    // The versions GitHub lists are still there, the installed one once.
    expect(bodyRows()).toHaveLength(3);
  });

  it("only says that no source lists a version when every source answered", () => {
    const none = { rows: [], snapshots: [] };
    const message = "No source lists a version.";
    renderTab(none, { errors: ["o/n: down"] });
    expect(screen.queryByText(message)).toBeNull();
    cleanup();
    renderTab(none, { loading: true });
    expect(screen.queryByText(message)).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Loading…");
    cleanup();
    renderTab(none);
    expect(screen.getByText(message)).toBeTruthy();
  });

  it("has no group headings when nothing is installed", () => {
    const [repo] = BA_RAPID;
    const versions = repo.versions.map((v) => ({ ...v, installed: false }));
    renderTab(
      gameVersionRows(
        { ...BA_GAME, installed: [] },
        [{ ...repo, versions }],
        "/data",
      ),
    );
    expect(groups()).toEqual([]);
    expect(bodyRows()).toHaveLength(4);
  });
});
