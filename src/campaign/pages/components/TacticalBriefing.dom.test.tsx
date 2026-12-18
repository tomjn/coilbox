// @vitest-environment happy-dom
/**
 * The Tactical briefing layout (issue #6270): the mission's map with its start
 * areas, the forces list, the caption over the map, and what the map box shows
 * when the picture cannot be read.
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Participant, RANDOM_SIDE } from "../../../play/participants";
import type { BriefingFact, Campaign, CampaignMission } from "../../model";

const h = vi.hoisted(() => ({
  minimap: {} as Record<string, unknown>,
  ladder: [] as unknown[],
  /** The map names the hub was asked about. */
  asked: [] as (string | undefined)[],
}));

vi.mock("../../../content/config", () => ({
  useUnitsyncMinimap: () => h.minimap,
}));
vi.mock("../../../play/config", () => ({
  usePreferredTarget: () => ({
    target: { enginePath: "engine", dataDir: "data" },
  }),
}));
vi.mock("@/hub/assets/useMapPicture", async () => ({
  ...(await vi.importActual<Record<string, unknown>>(
    "@/hub/assets/useMapPicture",
  )),
  useMapPictureLadder: (name: string | undefined) => {
    h.asked.push(name);
    return h.ladder;
  },
}));
vi.mock("@/startbox/StartBoxOverlay", () => ({
  StartBoxOverlay: ({ rects }: { rects: Record<string, unknown> }) => (
    <div data-testid="start-boxes">{Object.keys(rects).join(",")}</div>
  ),
}));
vi.mock("./Briefing", () => ({
  BriefingProse: ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock("./VoiceoverPlayer", () => ({ VoiceoverPlayer: () => null }));

const { TacticalBriefing } = await import("./TacticalBriefing");

afterEach(cleanup);

beforeEach(() => {
  h.asked = [];
  h.ladder = [{ from: "placeholder", name: "Tumult", size: null }];
  h.minimap = {
    url: "file:minimap.png",
    loading: false,
    widthElmos: 8192,
    heightElmos: 4096,
  };
});

function person(over: Partial<Participant>): Participant {
  return {
    id: "p",
    kind: "ai",
    name: "AI",
    ai: { shortName: "BARb", kind: "native" },
    side: "",
    color: [1, 0, 0],
    allyTeam: 1,
    spectator: false,
    ...over,
  };
}

const you = (over: Partial<Participant> = {}) =>
  person({
    id: "you",
    kind: "you",
    name: "Tom",
    ai: undefined,
    allyTeam: 0,
    color: [0, 0.5, 1],
    ...over,
  });

const RECTS = {
  "0": { left: 0, top: 0, right: 50, bottom: 50 },
  "1": { left: 150, top: 150, right: 200, bottom: 200 },
};

function show(
  over: {
    participants?: Participant[];
    startPosType?: number;
    startRects?: Record<string, unknown>;
    briefingFacts?: BriefingFact[];
    disabledUnits?: string[];
    voiceover?: { playing: boolean; time: number };
    captions?: boolean;
  } = {},
) {
  const campaign = {
    id: "c1",
    title: "Road",
    missions: [],
  } as unknown as Campaign;
  const mission = {
    id: "m1",
    title: "First",
    objectives: ["Hold the pass"],
    briefing: "Defend the pass.",
    snapshot: {
      gameName: "Game",
      mapName: "Tumult",
      participants: over.participants ?? [you()],
      startPosType: over.startPosType ?? 2,
      startRects: over.startRects ?? RECTS,
    },
    disabledUnits: over.disabledUnits ?? [],
    briefingFacts: over.briefingFacts,
    script: [
      { id: "1", text: "Hold the line", start: 2, end: 5 },
      { id: "2", text: "Moving up now", start: 8 },
    ],
  } as unknown as CampaignMission;
  return render(
    <TacticalBriefing
      campaign={campaign}
      mission={mission}
      voiceover={over.voiceover as never}
      captions={over.captions ?? true}
      onCaptionsChange={() => {}}
    />,
  );
}

const map = () => screen.queryByTestId("tactical-map");
const forces = () => screen.getByTestId("forces");
const rowsText = () =>
  [...forces().querySelectorAll("li")].map(
    (li) =>
      `${within(li).getByTestId("force-name").textContent}|${
        within(li).queryByTestId("force-detail")?.textContent ?? ""
      }`,
  );

describe("the map", () => {
  it("is the minimap, drawn at the map's own proportions", () => {
    show();
    const box = map() as HTMLElement;
    expect(box.querySelector("img")?.getAttribute("src")).toBe(
      "file:minimap.png",
    );
    expect(box.style.aspectRatio).toBe("2 / 1");
    expect(box.style.getPropertyValue("--map-ratio")).toBe("2");
  });

  it("is square when the map has no size to give", () => {
    h.minimap = { url: "file:minimap.png", loading: false };
    show();
    expect((map() as HTMLElement).style.aspectRatio).toBe("1 / 1");
  });

  it("has its name written above it, not over it", () => {
    show();
    const name = screen.getByTestId("tactical-map-name");
    expect(name.textContent).toBe("Tumult");
    // Over the picture it can cover a start area's label (#6309).
    expect(name.classList.contains("absolute")).toBe(false);
    expect((map() as HTMLElement).contains(name)).toBe(false);
    expect(
      name.compareDocumentPosition(map() as HTMLElement) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("shows a spinner while it loads", () => {
    h.minimap = { url: null, loading: true };
    show();
    expect(screen.getByRole("status")).toBeTruthy();
    expect(map()).toBeNull();
    expect(screen.queryByTestId("tactical-map-name")).toBeNull();
  });
});

describe("the start areas", () => {
  it("are drawn when the mission starts in boxes", () => {
    show({ startPosType: 2 });
    expect(screen.getByTestId("start-boxes").textContent).toBe("0,1");
  });

  it.each([0, 1, 3])("are not drawn in start mode %i", (mode) => {
    show({ startPosType: mode });
    expect(map()).toBeTruthy();
    expect(screen.queryByTestId("start-boxes")).toBeNull();
  });

  it("are not drawn when the mission has no boxes", () => {
    show({ startPosType: 2, startRects: {} });
    expect(map()).toBeTruthy();
    expect(screen.queryByTestId("start-boxes")).toBeNull();
  });
});

describe("a map whose picture cannot be read", () => {
  beforeEach(() => {
    h.minimap = { url: null, loading: false };
  });

  it("shows the map's name in its box", () => {
    show();
    expect(map()).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByTestId("tactical-map-name").textContent).toBe("Tumult");
  });

  it("asks the hub for a picture of the map", () => {
    show();
    expect(h.asked.at(-1)).toBe("Tumult");
  });

  it("does not ask the hub while the minimap is still loading", () => {
    h.minimap = { url: null, loading: true };
    show();
    expect(h.asked.at(-1)).toBeUndefined();
  });

  it("does not ask the hub when the minimap reads", () => {
    h.minimap = { url: "file:minimap.png", loading: false };
    show();
    expect(h.asked.at(-1)).toBeUndefined();
  });

  it("draws the hub's picture striped, with the name, and no start areas", () => {
    h.ladder = [
      {
        from: "bucket",
        url: "https://hub.example/tumult.png",
        width: 300,
        height: 100,
      },
      { from: "placeholder", name: "Tumult", size: null },
    ];
    show({ startPosType: 2 });
    const box = map() as HTMLElement;
    expect(box.querySelector("img")?.getAttribute("src")).toBe(
      "https://hub.example/tumult.png",
    );
    expect(box.querySelector("[data-not-installed]")).toBeTruthy();
    expect(box.style.aspectRatio).toBe("3 / 1");
    expect(screen.queryByTestId("start-boxes")).toBeNull();
    expect(screen.getByTestId("tactical-map-name").textContent).toBe("Tumult");
  });
});

describe("the forces", () => {
  it("lists each side's colour, name, side and AI, the player's team first", () => {
    show({
      participants: [
        you({ side: "Aven" }),
        person({
          id: "e",
          name: "Enemy",
          side: "Gear",
          allyTeam: 1,
          ai: { shortName: "BARb", kind: "native", name: "Barbarian" },
        }),
        person({ id: "a", name: "Friend", side: "", allyTeam: 0 }),
      ],
    });
    expect(rowsText()).toEqual([
      "You|Aven",
      "Friend|BARb",
      "Enemy|Gear · Barbarian",
    ]);
    const swatch = within(
      forces().querySelector("li") as HTMLElement,
    ).getByTestId("force-colour");
    expect((swatch as HTMLElement).style.backgroundColor).toMatch(
      /rgb\(0,? ?128,? ?255\)|rgb\(0 128 255\)/,
    );
  });

  it("calls the player You, not by their name", () => {
    show({ participants: [you({ name: "Tom" })] });
    expect(rowsText()).toEqual(["You|"]);
  });

  it("leaves out a spectating player and an empty slot", () => {
    show({
      participants: [
        you({ spectator: true }),
        person({ id: "empty", name: "Empty", ai: undefined }),
        person({ id: "e", name: "Enemy", side: "Gear" }),
      ],
    });
    expect(rowsText()).toEqual(["Enemy|Gear · BARb"]);
  });

  it("leaves a random side out", () => {
    show({
      participants: [
        you(),
        person({ id: "e", name: "Enemy", side: RANDOM_SIDE }),
      ],
    });
    expect(rowsText().at(-1)).toBe("Enemy|BARb");
  });

  it("is a heading and a list in the panel, not a label", () => {
    show();
    expect(
      screen.getByRole("heading", { name: "Forces", level: 2 }),
    ).toBeTruthy();
  });
});

describe("the facts", () => {
  it("do not repeat the side, the opponents or the map", () => {
    show({
      participants: [
        you({ side: "Aven" }),
        person({ id: "e", name: "Enemy", side: "Gear" }),
      ],
      briefingFacts: ["side", "opponents", "map"],
    });
    expect(screen.queryByTestId("briefing-facts")).toBeNull();
  });

  it("still say how many units are withheld", () => {
    show({
      briefingFacts: ["side", "opponents", "map", "restrictions"],
      disabledUnits: ["a", "b"],
    });
    expect(screen.getByTestId("briefing-facts").textContent).toBe(
      "2 units withheld",
    );
  });
});

describe("the caption", () => {
  it("runs along the bottom of the map while a line is spoken", () => {
    show({ voiceover: { playing: true, time: 3 } });
    const strip = screen.getByTestId("tactical-caption");
    expect(strip.textContent).toBe("Hold the line");
    expect(
      (strip.parentElement as HTMLElement).contains(
        screen.getByTestId("tactical-map-name"),
      ),
    ).toBe(true);
    // Once, over the map, and not again in the panel.
    expect(screen.getAllByText("Hold the line")).toHaveLength(1);
  });

  it("is not drawn between lines", () => {
    show({ voiceover: { playing: true, time: 6 } });
    expect(screen.queryByTestId("tactical-caption")).toBeNull();
  });

  it("is not drawn while the voiceover is paused", () => {
    show({ voiceover: { playing: false, time: 3 } });
    expect(screen.queryByTestId("tactical-caption")).toBeNull();
  });

  it("is not drawn when the player turned captions off", () => {
    show({ voiceover: { playing: true, time: 3 }, captions: false });
    expect(screen.queryByTestId("tactical-caption")).toBeNull();
  });
});

describe("the panel", () => {
  it("holds the title, the briefing text and the objectives", () => {
    show();
    expect(screen.getByRole("heading", { name: "First" })).toBeTruthy();
    expect(screen.getByText("Defend the pass.")).toBeTruthy();
    expect(screen.getByText("Hold the pass")).toBeTruthy();
  });
});
