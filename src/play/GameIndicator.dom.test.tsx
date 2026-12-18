// @vitest-environment happy-dom

/** The topbar's one indicator for the battle or game you are in (#6210). */

import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GameIndicator from "./GameIndicator";

const wire = vi.hoisted(() => ({
  play: {
    running: false,
    starting: false,
    relayed: false,
    kind: null as string | null,
    about: null as { screen: string; game?: string; map?: string } | null,
    cancel: vi.fn(),
  },
  connections: {} as Record<string, unknown>,
  logo: undefined as string | undefined,
  thumbs: new Map<string, { url: string; width: number; height: number }>(),
}));

vi.mock("./PlayProvider", () => ({ usePlay: () => wire.play }));
vi.mock("@/multiplayer/store", () => ({
  useMultiplayer: () => ({ connections: wire.connections, activeKey: null }),
}));
vi.mock("@/multiplayer/ignore", () => ({
  isIgnored: () => false,
  useIgnored: () => [{}],
}));
vi.mock("@/multiplayer/bindings", () => ({ mpRelayTraffic: vi.fn() }));
vi.mock("@/content/config", () => ({
  useScanTargetSelection: () => ({
    selected: { enginePath: "/engine", rootPath: "/data" },
  }),
  useUnitsyncScan: () => ({ data: null }),
  useUnitsyncGameHeaders: () => ({ headers: new Map() }),
  useUnitsyncThumbnails: () => ({ thumbs: wire.thumbs, loading: false }),
}));
vi.mock("@/content/branding", () => ({
  resolveBranding: () => undefined,
  useBrandingCatalog: () => [],
  useBrandingImage: () => wire.logo,
  useCachedImage: () => undefined,
}));
vi.mock("@/hub/gameIcons", () => ({ useHubGameArtUrl: () => undefined }));
vi.mock("@/components/ui/popover", () => ({
  Popover: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  PopoverTrigger: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  PopoverContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));

function inABattle() {
  wire.connections = {
    "alice@bar:8200": {
      live: true,
      mirror: {
        state: {
          currentBattle: 7,
          battles: {
            "7": {
              host: "Host",
              title: "Friday night",
              modname: "Splinter Faction 0.2",
              map: "Tumult",
              channel: null,
            },
          },
          channels: {},
          users: {},
        },
      },
    },
  };
}

function run(kind: string, screenPath: string) {
  wire.play.running = true;
  wire.play.kind = kind;
  wire.play.about = { screen: screenPath, game: "Game 1", map: "Tumult" };
}

const draw = () =>
  render(
    <MemoryRouter>
      <header>
        <GameIndicator />
      </header>
    </MemoryRouter>,
  );

const link = () => screen.queryByRole("link");

const squares = () =>
  [screen.getByTestId("game-icon"), screen.getByTestId("map-square")].map(
    (el) => ({
      state: el.dataset.state,
      width: el.style.width,
      height: el.style.height,
    }),
  );

beforeEach(() => {
  Object.assign(wire.play, {
    running: false,
    starting: false,
    kind: null,
    about: null,
  });
  wire.connections = {};
  wire.logo = undefined;
  wire.thumbs = new Map();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("draws nothing with no battle and no game", () => {
  const { container } = draw();
  expect(container.querySelector("header")?.childElementCount).toBe(0);
});

it("keeps its words off a narrow topbar, and in the tooltip", () => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(414);
  inABattle();
  draw();
  expect(screen.getByText("Friday night").className).toBe("sr-only");
  expect(link()?.getAttribute("title")).toBe("Friday night");
  vi.restoreAllMocks();
});

describe("where it goes", () => {
  it("opens the skirmish page for a skirmish", () => {
    run("skirmish", "/play/skirmish");
    draw();
    expect(link()?.getAttribute("href")).toBe("/play/skirmish");
    expect(link()?.getAttribute("title")).toBe("In progress");
    expect(link()?.getAttribute("aria-label")).toBe(
      "Open the screen that launched this game. In progress",
    );
  });

  it("opens the Conquest run a battle came from", () => {
    run("conquest", "/conquest/galaxy-9");
    draw();
    expect(link()?.getAttribute("href")).toBe("/conquest/galaxy-9");
  });

  it("opens the battle room, and names the battle", () => {
    inABattle();
    draw();
    expect(link()?.getAttribute("href")).toBe(
      "/battle?server=alice%40bar%3A8200",
    );
    expect(link()?.getAttribute("title")).toBe("Friday night");
    expect(link()?.getAttribute("aria-label")).toBe(
      "Open the battle room. Friday night",
    );
    expect(screen.getByText("Friday night")).toBeTruthy();
  });

  it("is not a link for a run with no record", () => {
    wire.play.running = true;
    draw();
    expect(link()).toBeNull();
    expect(screen.getByText("In progress")).toBeTruthy();
    expect(screen.getByRole("button", { name: "End game" })).toBeTruthy();
  });
});

describe("the two squares", () => {
  it("are the same size with pictures and without", () => {
    run("skirmish", "/play/skirmish");
    draw();
    const empty = squares();
    expect(empty.map((s) => s.state)).toEqual(["placeholder", "placeholder"]);
    cleanup();

    wire.logo = "logo.png";
    wire.thumbs = new Map([
      ["Tumult", { url: "map.png", width: 512, height: 256 }],
    ]);
    draw();
    const full = squares();
    expect(full.map((s) => s.state)).toEqual(["image", "image"]);

    const sizes = [...empty, ...full].map((s) => `${s.width} ${s.height}`);
    expect(new Set(sizes).size).toBe(1);
  });
});

it("has no X in a battle before its game starts", () => {
  inABattle();
  draw();
  expect(screen.queryByRole("button")).toBeNull();
});

it("takes at most a third of the topbar", () => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(900);
  inABattle();
  draw();
  expect(link()?.parentElement?.style.maxWidth).toBe("300px");
});
