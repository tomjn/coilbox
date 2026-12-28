// @vitest-environment happy-dom

/**
 * What the deep-link handler does with a second link while the first is still
 * being asked about (issue #3409).
 *
 * A link is written by whoever sent it, so the button a player has read must
 * keep doing what the words above it said. One prompt is open at a time across
 * all four kinds, and a link that arrives while one is open is refused with a
 * notice, whatever kinds the two are.
 *
 * The router, the fetch and the notice are stood in for or watched, so nothing
 * leaves the test and nothing is dialled.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeContainerCode } from "../container/container";
import {
  resetInviteStore,
  useInviteState,
} from "../multiplayer/invite/inviteStore";
import { dispatchDeepLink } from "./bus";
import { DeepLinkHandler } from "./DeepLinkHandler";

vi.mock("@tauri-apps/plugin-deep-link", () => ({
  getCurrent: async () => null,
  onOpenUrl: async () => () => {},
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: async () => {},
}));

let itemPageReachable = true;
let trustedHub = "https://hub.example";
vi.mock("../hub/config", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../hub/config")),
  useTrustedHubUrl: () => trustedHub,
  isHubItemPageReachable: () => itemPageReachable,
}));

// The handler reads the content folders for a file it is handed, which is not
// what these tests are about. The folders come from the frame's settings store.
vi.mock("../downloads/config", () => ({
  useWriteRoot: () => ({ path: undefined, loading: false }),
  useArchiveInstallSettings: () => ({
    move: false,
    noPrompt: false,
    setMove: () => {},
    setNoPrompt: () => {},
  }),
}));

const notify = vi.fn();
// The handler reads which content folder the replay library lists.
vi.mock("../content/config", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../content/config")),
  useScanTargetSelection: () => ({ selected: null }),
}));

vi.mock("../notify/notify", () => ({
  notify: (input: unknown) => notify(input),
}));

const fetchImportPlan = vi.fn(
  (_url: string, _fetch: unknown): Promise<never> => new Promise(() => {}),
);
vi.mock("./fetchImport", () => ({
  fetchImportPlan: (url: string, fetch: unknown) => fetchImportPlan(url, fetch),
}));

const findOrFetchReplay = vi.fn();
vi.mock("./hubReplay", () => ({
  findOrFetchReplay: (o: unknown) => findOrFetchReplay(o),
}));

const BUSY =
  "Another link is still open. Answer or close it, then open this link again.";

const code = encodeContainerCode("preset", 1, {
  participants: [],
  gameName: "Balanced Annihilation",
  mapName: "Comet Catcher",
  startPosType: 2,
  modOptionValues: {},
});

/** One link of each kind, with what the dialog it opens says and what its
 * confirm button is called. */
const LINKS = {
  room: {
    url: "coilbox://room?address=192.168.1.45&port=8200",
    says: "Join the room at 192.168.1.45:8200?",
    confirm: "Open the join form",
  },
  open: {
    url: "coilbox://open?screen=map&id=Comet%20Catcher",
    says: 'Open the map "Comet Catcher".',
    confirm: "Open",
  },
  import: {
    url: `coilbox://import?code=${encodeURIComponent(code)}`,
    says: "shared with you. Import it?",
    confirm: "Continue",
  },
  importUrl: {
    url: "coilbox://import?url=https%3A%2F%2Fpaste.example%2Fa.txt",
    says: "This link downloads an import from paste.example.",
    confirm: "Fetch and check",
  },
} as const;

/** A link that is for the second place, and different from every one above. */
const SECOND = {
  room: "coilbox://room?address=10.0.0.9&port=9000",
  open: "coilbox://open?screen=game&id=Evil",
  import: "coilbox://import?url=https%3A%2F%2Fevil.example%2Fb.txt",
  hubShare: "coilbox://import?url=https%3A%2F%2Fhub.example%2Fi%2Fsome-item",
  join: "coilbox://join?server=evil.example%3A8200&battle=1",
};

let where = "";
let state: unknown = null;
function Where() {
  const location = useLocation();
  where = location.pathname + location.search;
  state = location.state;
  return null;
}

let invitePrompt: unknown = null;
function InvitePrompt() {
  invitePrompt = useInviteState().prompt;
  return null;
}

function draw() {
  return render(
    <MemoryRouter initialEntries={["/home"]}>
      <Where />
      <InvitePrompt />
      <DeepLinkHandler>
        <p>app</p>
      </DeepLinkHandler>
    </MemoryRouter>,
  );
}

function arrive(url: string) {
  act(() => dispatchDeepLink(url));
}

const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));

const refusals = () =>
  notify.mock.calls.filter(([n]) => (n as { body: string }).body === BUSY);

beforeEach(() => {
  itemPageReachable = true;
  trustedHub = "https://hub.example";
  where = "";
  state = null;
  invitePrompt = null;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  resetInviteStore();
});

describe("a room link", () => {
  it("shows the address in the one form a join link's is shown in", () => {
    draw();
    arrive("coilbox://room?address=Tom-Laptop.LOCAL.&port=08200");
    expect(
      screen.getByText("Join the room at tom-laptop.local:8200?"),
    ).toBeTruthy();
    expect(screen.queryByText(/Tom-Laptop/)).toBeNull();
  });

  it("shows an IPv6 address in brackets, with its port (issue #3420)", () => {
    draw();
    arrive("coilbox://room?address=%5B2001%3ADB8%3A%3A1%5D&port=8200");
    expect(
      screen.getByText("Join the room at [2001:db8::1]:8200?"),
    ).toBeTruthy();
  });

  it("is refused with a notice when its address is not an address", () => {
    draw();
    arrive("coilbox://room?address=known%40evil.example&port=8200");
    expect(
      screen.queryByRole("button", { name: "Open the join form" }),
    ).toBeNull();
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Ignored a coilbox link",
        body: "This room link's address is not an address.",
        level: "error",
      }),
    );
  });

  it("hands the form the address the dialog showed", () => {
    draw();
    arrive("coilbox://room?address=0x7f.1&port=8200");
    expect(screen.getByText("Join the room at 127.0.0.1:8200?")).toBeTruthy();
    press("Open the join form");
    expect(where).toBe("/battles");
    expect(state).toEqual({
      deeplinkRoom: { address: "127.0.0.1", port: 8200 },
    });
  });
});

describe("a second link while a first is open", () => {
  const firsts = Object.keys(LINKS) as (keyof typeof LINKS)[];
  const seconds = Object.keys(SECOND) as (keyof typeof SECOND)[];

  for (const first of firsts) {
    for (const second of seconds) {
      it(`refuses a ${second} link while a ${first} link is open, and Confirm still does the first`, () => {
        draw();
        arrive(LINKS[first].url);
        expect(
          screen.getByText(LINKS[first].says, { exact: false }),
        ).toBeTruthy();

        arrive(SECOND[second]);

        expect(refusals()).toHaveLength(1);
        expect(refusals()[0][0]).toMatchObject({
          title: "Ignored a coilbox link",
          level: "error",
        });
        // The words on screen are still the first link's.
        expect(
          screen.getByText(LINKS[first].says, { exact: false }),
        ).toBeTruthy();
        expect(screen.queryByText(/evil\.example/)).toBeNull();
        expect(screen.queryByText(/Evil/)).toBeNull();
        expect(screen.queryByText(/10\.0\.0\.9/)).toBeNull();
        expect(invitePrompt).toBeNull();
        expect(fetchImportPlan).not.toHaveBeenCalled();

        press(LINKS[first].confirm);

        if (first === "room") {
          expect(where).toBe("/battles");
          expect(state).toEqual({
            deeplinkRoom: { address: "192.168.1.45", port: 8200 },
          });
        } else if (first === "open") {
          expect(where).toBe("/library/maps/Comet%20Catcher");
        } else if (first === "import") {
          expect(where).toContain("/play/skirmish?import=");
        } else {
          expect(fetchImportPlan).toHaveBeenCalledTimes(1);
          expect(fetchImportPlan.mock.calls[0][0]).toBe(
            "https://paste.example/a.txt",
          );
        }
      });
    }
  }

  it("takes the next link once the first has been cancelled", () => {
    draw();
    arrive(LINKS.room.url);
    arrive(SECOND.open);
    expect(refusals()).toHaveLength(1);

    press("Cancel");
    arrive(SECOND.open);
    expect(refusals()).toHaveLength(1);
    expect(screen.getByText('Open the game "Evil".')).toBeTruthy();
  });

  it("takes the next link once the first has been confirmed", () => {
    draw();
    arrive(LINKS.open.url);
    press("Open");
    arrive(SECOND.room);
    expect(refusals()).toHaveLength(0);
    expect(screen.getByText("Join the room at 10.0.0.9:9000?")).toBeTruthy();
  });

  it("refuses a link while a fetch is running, so its answer cannot replace theirs", () => {
    draw();
    arrive("coilbox://import?url=https%3A%2F%2Fhub.example%2Fgallery");
    expect(fetchImportPlan).toHaveBeenCalledTimes(1);

    arrive(SECOND.room);
    arrive(SECOND.join);

    expect(refusals()).toHaveLength(2);
    expect(screen.queryByText(/10\.0\.0\.9/)).toBeNull();
    expect(invitePrompt).toBeNull();
  });
});

describe("a link while a join invite is open", () => {
  it("refuses a room, open and import link, and the invite stays what it said", () => {
    draw();
    arrive("coilbox://join?server=lobby.example.com%3A8200&battle=42");
    const prompt = invitePrompt;
    expect(prompt).not.toBeNull();

    for (const url of [
      LINKS.room.url,
      LINKS.open.url,
      LINKS.import.url,
      LINKS.importUrl.url,
      SECOND.hubShare,
    ]) {
      arrive(url);
    }

    expect(refusals()).toHaveLength(5);
    expect(invitePrompt).toBe(prompt);
    expect(
      screen.queryByRole("button", {
        name: /Open the join form|Continue|Fetch and check/,
      }),
    ).toBeNull();
    expect(where).toBe("/home");
  });

  it("refuses a second join link, as before", () => {
    draw();
    arrive("coilbox://join?server=lobby.example.com%3A8200&battle=42");
    const prompt = invitePrompt;
    arrive(SECOND.join);
    expect(invitePrompt).toBe(prompt);
    expect(notify).toHaveBeenCalledTimes(1);
  });
});

describe("a link that is not valid while a prompt is open", () => {
  it("is still reported, and still changes nothing", () => {
    draw();
    arrive(LINKS.room.url);
    arrive("coilbox://room?address=known%40evil.example&port=8200");
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        body: "This room link's address is not an address.",
      }),
    );
    expect(screen.getByText(LINKS.room.says)).toBeTruthy();
  });
});

describe("a hub item link when the hub item page is not reachable", () => {
  const link = (url: string) =>
    `coilbox://import?url=${encodeURIComponent(url)}`;
  const answer = () =>
    fetchImportPlan.mockImplementationOnce(() =>
      Promise.resolve({
        ok: true,
        host: "hub.example",
        text: "",
        plan: {
          kind: "preset",
          phrase: "preset",
          route: "/play/skirmish?import=abc",
          warnings: [],
        },
      } as never),
    );

  beforeEach(() => {
    itemPageReachable = false;
  });

  it("fetches the container for an /i/ link and carries the item id to the importer", async () => {
    answer();
    draw();
    arrive(link("https://hub.example/i/some-item"));
    expect(fetchImportPlan).toHaveBeenCalledTimes(1);
    expect(fetchImportPlan.mock.calls[0][0]).toBe(
      "https://hub.example/i/some-item",
    );
    expect(where).toBe("/home");
    await act(async () => {});
    press("Continue");
    expect(where).toBe("/play/skirmish?import=abc&hub=some-item");
  });

  it("fetches the container, not the web page, for an /item/ link", async () => {
    answer();
    draw();
    arrive(link("https://hub.example/item/some-item?from=discord"));
    expect(fetchImportPlan).toHaveBeenCalledTimes(1);
    expect(fetchImportPlan.mock.calls[0][0]).toBe(
      "https://hub.example/i/some-item",
    );
    await act(async () => {});
    press("Continue");
    expect(where).toBe("/play/skirmish?import=abc&hub=some-item");
  });

  it("fetches from the configured hub for a link on the old vercel address", async () => {
    trustedHub = "https://hub.coilbox.org";
    answer();
    draw();
    arrive(link("https://coilbox-hub.vercel.app/i/some-item"));
    expect(fetchImportPlan).toHaveBeenCalledTimes(1);
    expect(fetchImportPlan.mock.calls[0][0]).toBe(
      "https://hub.coilbox.org/i/some-item",
    );
    await act(async () => {});
    press("Continue");
    expect(where).toBe("/play/skirmish?import=abc&hub=some-item");
  });

  it("keeps a path prefix on the configured hub", () => {
    trustedHub = "https://hub.example/base/";
    answer();
    draw();
    arrive(link("https://hub.example/base/item/some-item"));
    expect(fetchImportPlan.mock.calls[0][0]).toBe(
      "https://hub.example/base/i/some-item",
    );
  });

  it("leaves a link to another site without an item id", async () => {
    answer();
    draw();
    arrive(link("https://evil.example/i/some-item"));
    press("Fetch and check");
    await act(async () => {});
    press("Continue");
    expect(where).toBe("/play/skirmish?import=abc");
  });

  it("still opens the item page when it is reachable", () => {
    itemPageReachable = true;
    draw();
    arrive(link("https://hub.example/i/some-item"));
    expect(fetchImportPlan).not.toHaveBeenCalled();
    expect(where).toBe("/hub/some-item");
  });
});

describe("a hub widget link (issue #5552)", () => {
  const link = (url: string) =>
    `coilbox://import?url=${encodeURIComponent(url)}`;

  it.each([
    "https://hub.example/api/v1/widgets/some-widget",
    "https://hub.example/widget/some-widget",
  ])("opens the Widgets page for %s, fetching nothing", (url) => {
    draw();
    arrive(link(url));
    expect(where).toBe("/library/widgets?hubWidget=some-widget");
    expect(fetchImportPlan).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: "Fetch and check" }),
    ).toBeNull();
  });

  it("asks before contacting another site with the same path", () => {
    draw();
    arrive(link("https://evil.example/api/v1/widgets/some-widget"));
    expect(where).toBe("/home");
    expect(
      screen.getByRole("button", { name: "Fetch and check" }),
    ).toBeTruthy();
  });

  it("is refused while another prompt is open", () => {
    draw();
    arrive(LINKS.room.url);
    arrive(link("https://hub.example/api/v1/widgets/some-widget"));
    expect(refusals()).toHaveLength(1);
    expect(where).toBe("/home");
  });
});

describe("a replay link by game id (issue #5509)", () => {
  const game = "0123456789abcdef0123456789abcdef";
  const link = `coilbox://open?screen=replay&game=${game}`;

  it("looks for nothing until it is agreed to, then opens what it found", async () => {
    findOrFetchReplay.mockResolvedValue({
      fileName: "mine.sdfz",
      root: "/write",
    });
    draw();
    arrive(link);
    expect(screen.getByText(`Open the replay of match ${game}?`)).toBeTruthy();
    expect(findOrFetchReplay).not.toHaveBeenCalled();

    await act(async () => press("Open"));
    expect(findOrFetchReplay).toHaveBeenCalledWith(
      expect.objectContaining({ gameId: game, hubUrl: "https://hub.example" }),
    );
    expect(where).toBe("/play/replays/mine.sdfz?root=%2Fwrite");
  });

  it("says it is downloading, and takes no second link meanwhile", async () => {
    findOrFetchReplay.mockImplementation(
      (o: { onDownload: () => void }) =>
        new Promise(() => {
          o.onDownload();
        }),
    );
    draw();
    arrive(link);
    await act(async () => press("Open"));
    expect(screen.getByText("Downloading the replay")).toBeTruthy();
    arrive(link);
    expect(refusals()).toHaveLength(1);
  });

  it("says why when there is no replay to open", async () => {
    findOrFetchReplay.mockRejectedValue(new Error("Checksum mismatch"));
    draw();
    arrive(link);
    await act(async () => press("Open"));
    expect(notify).toHaveBeenCalledWith({
      title: "Could not open the replay",
      body: "Checksum mismatch",
      level: "error",
    });
    expect(where).toBe("/home");
    expect(screen.queryByText("Looking for the replay")).toBeNull();
  });
});
