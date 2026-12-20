// @vitest-environment happy-dom
/**
 * Getting a skin from a link and putting one on the hub (issue #5805). A link
 * goes through the real deep-link handler to the real Skins page. The hub is a
 * stubbed `fetch` and stubbed IPC, GitHub and the skins plugin are faked, so
 * nothing leaves the test.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetHubAccounts } from "@/hub/account";
import { dispatchDeepLink } from "../deeplink/bus";
import {
  installSettingsStorage,
  memorySettingsStorage,
} from "../lib/storedSetting";

const HUB = "https://hub.example";
const REPO = "someone/core-prime";
const REPO_LINK = `coilbox://import?url=https://github.com/${REPO}`;
const HUB_LINK = `coilbox://import?url=${HUB}/api/v1/skins/abc`;
const PAGE = `${HUB}/skin/abc`;

const fake = vi.hoisted(() => ({
  hub: true,
  distribution: {} as Record<string, unknown>,
  /** The tag of the installed skin from GitHub, or null for none. */
  installed: null as string | null,
  release: vi.fn(),
  download: vi.fn(),
  commit: vi.fn(),
  discard: vi.fn(),
  update: vi.fn(),
  publish: vi.fn(),
  notify: vi.fn(),
  fetch: vi.fn(),
}));

const skinJson = JSON.stringify({ version: 1, name: "Core Prime" });
const files = { json: skinJson, files: ["skin.json"], texts: {} };

vi.mock("./bindings", () => ({
  skinList: async () => ({
    items: fake.installed
      ? [
          {
            id: "one",
            name: "Core Prime",
            source: { type: "github", repo: REPO, tag: fake.installed },
            agreed: { css: false, panel: false, sound: false, atMs: 1 },
            autoUpdate: false,
          },
        ]
      : [],
    bundled: [],
  }),
  skinRead: async () => files,
  skinDownloadPrepare: async () => ({ dir: "/tmp/skins", maxBytes: 1000 }),
  skinStage: async () => ({ token: "t1", ...files }),
  skinCommit: (args: unknown) => fake.commit(args),
  skinUpdate: (args: unknown) => fake.update(args),
  skinDiscard: (args: unknown) => fake.discard(args),
}));
vi.mock("../game-updates/bindings", () => ({
  dlGithubLatestRelease: (args: unknown) => fake.release(args),
}));
vi.mock("../downloads/bindings", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../downloads/bindings")),
  dlDownloadFileRaw: (args: unknown) => fake.download(args),
}));
vi.mock("@tauri-apps/api/core", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@tauri-apps/api/core")),
  Channel: class {},
  invoke: async (command: string, args: unknown) => {
    const ok = (data: unknown) => ({ success: true, data });
    switch (command) {
      case "plugin:coilbox-hub|hub_account":
        return ok({ signedIn: true, account: null, problem: null });
      case "plugin:coilbox-hub|hub_publish_skin":
        return ok(await fake.publish(args));
      default:
        throw new Error(`unexpected command ${command}`);
    }
  },
}));
vi.mock("../profile/profile", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../profile/profile")>()),
  getDistributionProfile: () => fake.distribution,
  getProfileSource: () => "default",
  isHubEnabled: () => fake.hub,
}));
vi.mock("@/hub/config", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@/hub/config")),
  useHubUrl: () => HUB,
  useTrustedHubUrl: () => (fake.hub ? HUB : null),
}));
vi.mock("../notify/notify", () => ({ notify: fake.notify }));
vi.mock("@tauri-apps/plugin-deep-link", () => ({
  getCurrent: async () => null,
  onOpenUrl: async () => () => {},
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: async () => {} }));
vi.mock("../downloads/config", () => ({
  useWriteRoot: () => ({ path: undefined, loading: false }),
  useArchiveInstallSettings: () => ({ move: false, noPrompt: false }),
}));
vi.mock("../content/config", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../content/config")),
  useScanTargetSelection: () => ({ selected: null }),
}));

const { DeepLinkHandler } = await import("../deeplink/DeepLinkHandler");
const { default: SkinsSettings } = await import("./SkinsSettings");

const release = (name = "skin.zip", tag = "v2") => ({
  tag,
  assets: [{ name, size: 10, url: "https://github.test/skin.zip" }],
});

function draw(at = "/home") {
  return render(
    <MemoryRouter initialEntries={[at]}>
      <DeepLinkHandler>
        <Routes>
          <Route path="/settings/skins" element={<SkinsSettings />} />
          <Route path="*" element={<p>elsewhere</p>} />
        </Routes>
      </DeepLinkHandler>
    </MemoryRouter>,
  );
}
const arrive = (url: string) => act(() => dispatchDeepLink(url));
const press = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));
const button = (name: string) => screen.findByRole("button", { name });
const notice = () =>
  fake.notify.mock.calls.at(-1)?.[0] as { title: string; body?: string };
const noticed = () => waitFor(() => expect(fake.notify).toHaveBeenCalled());
/** The requests the app made to count an install. */
const installPosts = () =>
  fake.fetch.mock.calls.filter(([url]) => String(url).endsWith("/installed"));
const untouched = () => {
  expect(fake.release).not.toHaveBeenCalled();
  expect(fake.download).not.toHaveBeenCalled();
};

beforeEach(() => {
  installSettingsStorage(memorySettingsStorage());
  forgetHubAccounts();
  fake.hub = true;
  fake.distribution = {};
  fake.installed = null;
  fake.release.mockResolvedValue(release());
  fake.download.mockResolvedValue({ path: "/tmp/skins/skin.zip" });
  fake.commit.mockResolvedValue({ id: "one", name: "Core Prime" });
  fake.discard.mockResolvedValue({});
  fake.publish.mockResolvedValue({ status: 201, body: { page_url: PAGE } });
  fake.fetch.mockResolvedValue(
    new Response(
      JSON.stringify({
        id: "abc",
        repo: REPO,
        title: "Core Prime",
        description: "A dark red command console.",
        author: "someone",
        image_url: `${HUB}/assets/skins/abc/123`,
      }),
    ),
  );
  vi.stubGlobal("fetch", fake.fetch);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("a hub skin link", () => {
  it("shows the listing and asks GitHub nothing until the button", async () => {
    draw();
    arrive(HUB_LINK);

    expect(await screen.findByText("A dark red command console.")).toBeTruthy();
    expect(screen.getByText("By someone")).toBeTruthy();
    expect(screen.getByText(`github.com/${REPO}`)).toBeTruthy();
    expect(document.querySelector("img")?.getAttribute("src")).toBe(
      `${HUB}/assets/skins/abc/123`,
    );
    expect(fake.fetch).toHaveBeenCalledWith(
      `${HUB}/api/v1/skins/abc`,
      expect.anything(),
    );
    untouched();

    press("Get from GitHub");
    fireEvent.click(await button("Install"));
    await waitFor(() =>
      expect(fake.commit).toHaveBeenCalledWith(
        expect.objectContaining({
          token: "t1",
          source: { type: "github", repo: REPO, tag: "v2" },
        }),
      ),
    );
    await waitFor(() =>
      expect(installPosts()).toEqual([
        [`${HUB}/api/v1/skins/abc/installed`, { method: "POST" }],
      ]),
    );
  });

  it("counts nothing until the install is confirmed", async () => {
    draw();
    arrive(HUB_LINK);
    fireEvent.click(await button("Get from GitHub"));
    await button("Install");
    expect(installPosts()).toHaveLength(0);

    press("Cancel");
    await waitFor(() => expect(fake.discard).toHaveBeenCalled());
    expect(installPosts()).toHaveLength(0);
  });

  it("offers an update, not a second copy, of an installed skin", async () => {
    fake.installed = "v1";
    fake.update.mockResolvedValue({ id: "two", name: "Core Prime" });
    draw();
    arrive(HUB_LINK);
    fireEvent.click(await button("Get from GitHub"));

    fireEvent.click(await button("Update"));
    await waitFor(() => expect(fake.update).toHaveBeenCalled());
    expect(fake.commit).not.toHaveBeenCalled();
    expect(installPosts()).toHaveLength(0);
  });

  it("says so when the installed skin has nothing newer", async () => {
    fake.installed = "v2";
    draw();
    arrive(HUB_LINK);
    fireEvent.click(await button("Get from GitHub"));

    expect(
      await screen.findByText("Core Prime is already installed."),
    ).toBeTruthy();
    expect(fake.discard).toHaveBeenCalledWith({ token: "t1" });
    expect(installPosts()).toHaveLength(0);
  });
});

describe("a GitHub repo address", () => {
  it("asks first, then offers the skin.zip it finds", async () => {
    draw();
    arrive(REPO_LINK);
    untouched();

    press("Fetch and check");

    expect(await button("Install")).toBeTruthy();
    expect(fake.release).toHaveBeenCalledWith({ repo: REPO });
    expect(screen.getByText(`github.com/${REPO}, release v2`)).toBeTruthy();
    expect(fake.commit).not.toHaveBeenCalled();
  });

  it("counts nothing once installed, since it is not from a listing", async () => {
    draw();
    arrive(REPO_LINK);
    press("Fetch and check");
    fireEvent.click(await button("Install"));
    await waitFor(() => expect(fake.commit).toHaveBeenCalled());
    expect(installPosts()).toHaveLength(0);
  });

  it("is not a skin when the release has no skin.zip", async () => {
    fake.release.mockResolvedValue(release("coilbox.dmg"));
    draw();
    arrive(REPO_LINK);
    press("Fetch and check");
    await noticed();

    expect(notice().title).toBe(`${REPO} is not a skin`);
    expect(notice().body).toContain("no file named skin.zip");
    expect(fake.download).not.toHaveBeenCalled();
  });

  it("is not a skin when the repo has no release", async () => {
    fake.release.mockRejectedValue(
      new Error(
        JSON.stringify({
          code: "downloads.github.no_release",
          params: { repo: REPO },
          fallback: "No release.",
        }),
      ),
    );
    draw();
    arrive(REPO_LINK);
    press("Fetch and check");
    await noticed();

    expect(notice().title).toBe(`${REPO} is not a skin`);
  });

  it("leaves a deeper address to the ordinary import", () => {
    draw();
    arrive(
      `coilbox://import?url=https://github.com/${REPO}/releases/download/v1/a.json`,
    );
    expect(screen.getByText("Download an import")).toBeTruthy();
  });
});

describe('a profile with "skinPicker": false', () => {
  it.each([HUB_LINK, REPO_LINK])("says why, and gets nothing: %s", (link) => {
    fake.distribution = { skinPicker: false };
    draw();
    arrive(link);

    expect(notice().body).toBe(
      "This version of Coilbox is set up not to let you add skins.",
    );
    expect(screen.getByText("elsewhere")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(fake.fetch).not.toHaveBeenCalled();
    untouched();
  });
});

describe('a profile with "hub": false', () => {
  it("treats a GitHub address as any other address", () => {
    fake.hub = false;
    draw();
    arrive(REPO_LINK);
    expect(screen.getByText("Download an import")).toBeTruthy();
  });

  it("does not open a hub listing", () => {
    fake.hub = false;
    draw();
    arrive(HUB_LINK);
    expect(screen.getByText("Download an import")).toBeTruthy();
    expect(fake.fetch).not.toHaveBeenCalled();
  });

  it("does not offer Show on the hub", async () => {
    fake.hub = false;
    fake.installed = "v2";
    draw("/settings/skins");
    await button("Remove Core Prime");
    expect(screen.queryByRole("button", { name: /on the hub/ })).toBeNull();
  });
});

describe("Show on the hub", () => {
  const send = async () => {
    fake.installed = "v2";
    draw("/settings/skins");
    fireEvent.click(await button("Show on the hub: Core Prime"));
    fireEvent.click(await button("Send to hub"));
  };

  it("sends the repo and links to the new listing", async () => {
    await send();

    expect(await screen.findByText("Added to the Coilbox hub.")).toBeTruthy();
    expect(fake.publish).toHaveBeenCalledWith({ hubUrl: HUB, repo: REPO });
    expect(screen.getByText(PAGE)).toBeTruthy();
  });

  it.each([
    [400, "invalid"],
    [422, "unreachable"],
    [422, "too_large"],
    [422, "not_a_skin"],
    [409, "duplicate"],
    [409, "taken_down"],
  ])("shows the hub's sentence for %i %s", async (status, reason) => {
    const error = `The hub's sentence for ${reason}.`;
    const skin = reason === "duplicate" ? { page_url: PAGE } : undefined;
    fake.publish.mockResolvedValue({ status, body: { error, reason, skin } });
    await send();

    expect(await screen.findByText(error)).toBeTruthy();
    expect(screen.queryByText("View on the hub") !== null).toBe(
      reason === "duplicate",
    );
  });

  it("says to sign in again when the hub refuses the sign-in", async () => {
    fake.publish.mockResolvedValue({ status: 401, body: { error: "No." } });
    await send();

    expect(
      await screen.findByText(/would not accept your sign-in/),
    ).toBeTruthy();
  });
});
