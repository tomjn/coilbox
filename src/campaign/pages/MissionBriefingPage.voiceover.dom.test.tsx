// @vitest-environment happy-dom
/**
 * A briefing's voiceover (issue #6268): the player, the captions drawn from the
 * mission's script, who is speaking, the transcript, and what starts and stops
 * the sound. The audio element's clock is stubbed, and animation frames are
 * turned by hand.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readProgressFile } from "../progress";

const h = vi.hoisted(() => ({
  mission: {} as Record<string, unknown>,
  cast: undefined as unknown,
  run: {} as Record<string, unknown>,
  /** Whether the webview refuses to start the sound. */
  refuse: false,
  /** Everything the audio element and the run were asked, in order. */
  calls: [] as string[],
}));

vi.mock("@picoframe/frame", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
  useHideSidebar: () => {},
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (s: TemplateStringsArray, ...values: unknown[]) =>
      s.reduce(
        (out, part, i) => out + part + (i < values.length ? values[i] : ""),
        "",
      ),
  }),
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("../campaigns", () => ({
  useCampaigns: () => ({
    campaigns: [
      {
        campaign: {
          id: "c1",
          title: "The long road",
          missions: [h.mission],
          cast: h.cast,
        },
        source: "local",
      },
    ],
    loading: false,
  }),
  useCampaignProgress: () => ({
    progress: readProgressFile(
      JSON.stringify({
        campaigns: { c1: { completedMissionIds: [], updatedAt: "" } },
      }),
    ),
    error: null,
  }),
}));
vi.mock("../run", () => ({ useMissionRun: () => h.run }));
vi.mock("../../general/features", () => ({ useFeature: () => false }));
vi.mock("../../profile/hidden", () => ({ isProfileHidden: () => false }));
vi.mock("./components/useMissionUnit", () => ({
  useMissionUnit: () => ({ unavailable: false }),
}));
vi.mock("../map/useCampaignMap", () => ({
  useCampaignMap: () => ({ state: "none" }),
}));
vi.mock("../panorama", () => ({
  useCampaignImage: (_id: string, ref?: { file?: string }) =>
    ref?.file ? `url:${ref.file}` : undefined,
}));
vi.mock("../mediaProbe", () => ({ useCampaignMediaFailed: () => false }));
vi.mock("./components/BriefingFallbackBackdrop", () => ({
  BriefingFallbackBackdrop: () => null,
  LIGHT_SCRIM: "",
  PICTURE_SCRIM: "",
}));
vi.mock("./components/Briefing", () => ({
  BriefingProse: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="prose">{children}</div>
  ),
}));
vi.mock("../../content/pages/components/ReplayHistoryList", () => ({
  ReplayHistoryList: () => <div />,
}));
vi.mock("../../play/config", () => ({
  usePreferredTarget: () => ({ target: undefined }),
}));
vi.mock("../../content/config", () => ({ invalidateMapPreview: () => {} }));

const { default: MissionBriefingPage } = await import("./MissionBriefingPage");
const { initials } = await import("./components/SpeakerLine");

/* The audio element's clock, kept apart from happy-dom's own. */
const clocks = new WeakMap<
  HTMLMediaElement,
  { time: number; duration: number; paused: boolean }
>();
function clockOf(el: HTMLMediaElement) {
  let c = clocks.get(el);
  if (!c) {
    c = { time: 0, duration: 90, paused: true };
    clocks.set(el, c);
  }
  return c;
}

/* Animation frames, turned by hand. */
const frames = new Map<number, FrameRequestCallback>();
let nextFrame = 1;

const audio = () => document.querySelector("audio") as HTMLAudioElement;

/** Move the audio to `seconds` and let one animation frame read it. */
function at(seconds: number) {
  clockOf(audio()).time = seconds;
  act(() => {
    const waiting = [...frames.values()];
    frames.clear();
    for (const cb of waiting) cb(0);
  });
}

const mara = {
  id: "mara",
  name: "Commander Mara",
  colour: "200 80% 50%",
  portrait: { kind: "file", file: "mara.png" },
};
const sol = { id: "sol", name: "Sol Reyes", colour: "20 90% 50%" };

const voiceover = { kind: "file", file: "vo.mp3" };
const script = [
  { id: "1", speaker: "mara", text: "Hold the line", start: 2, end: 5 },
  { id: "2", speaker: "sol", text: "Moving up now", start: 8 },
];

function open(mission: Record<string, unknown>, cast: unknown = [mara, sol]) {
  h.mission = {
    id: "m1",
    title: "Second",
    briefing: "Defend the pass.",
    objectives: [],
    snapshot: { gameName: "Game 1", mapName: "Map" },
    voiceover,
    script,
    ...mission,
  };
  h.cast = cast;
  const view = render(
    <MemoryRouter initialEntries={["/campaign/c1/m1"]}>
      <Routes>
        <Route
          path="/campaign/:id/:missionId"
          element={<MissionBriefingPage />}
        />
      </Routes>
    </MemoryRouter>,
  );
  return view;
}

/** Open the briefing and press its Play button. */
async function play(mission: Record<string, unknown> = {}, cast?: unknown) {
  const view = cast === undefined ? open(mission) : open(mission, cast);
  await act(async () => {});
  fireEvent.click(
    screen.getByRole("button", { name: "Play Briefing voiceover" }),
  );
  await act(async () => {});
  return view;
}

beforeEach(() => {
  h.refuse = false;
  h.calls = [];
  h.run = {
    needs: [],
    unfinished: null,
    phase: "briefing",
    leftOut: [],
    canStart: true,
    start: () => h.calls.push("start"),
  };
  localStorage.clear();
  frames.clear();
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    frames.set(nextFrame, cb);
    return nextFrame++;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    frames.delete(id);
  });
  Object.defineProperties(HTMLMediaElement.prototype, {
    currentTime: {
      configurable: true,
      get(this: HTMLMediaElement) {
        return clockOf(this).time;
      },
      set(this: HTMLMediaElement, v: number) {
        clockOf(this).time = v;
      },
    },
    duration: {
      configurable: true,
      get(this: HTMLMediaElement) {
        return clockOf(this).duration;
      },
    },
    paused: {
      configurable: true,
      get(this: HTMLMediaElement) {
        return clockOf(this).paused;
      },
    },
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    h.calls.push("play");
    if (h.refuse) {
      return Promise.reject(new DOMException("blocked", "NotAllowedError"));
    }
    clockOf(this).paused = false;
    this.dispatchEvent(new Event("play"));
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    h.calls.push("pause");
    if (clockOf(this).paused) return;
    clockOf(this).paused = true;
    this.dispatchEvent(new Event("pause"));
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the captions", () => {
  it("show the line, its speaker and their portrait at the line's start", async () => {
    await play();
    at(1);
    expect(screen.queryByText("Hold the line")).toBeNull();
    at(2.5);
    expect(screen.getByText("Hold the line")).toBeTruthy();
    expect(screen.getByText("Commander Mara")).toBeTruthy();
    expect(document.querySelector("img")?.getAttribute("src")).toBe(
      "url:mara.png",
    );
  });

  it("show nothing in the gap after a line's end", async () => {
    await play();
    at(2.5);
    expect(screen.getByText("Hold the line")).toBeTruthy();
    at(6);
    expect(screen.queryByText("Hold the line")).toBeNull();
    expect(screen.queryByText("Moving up now")).toBeNull();
    at(9);
    expect(screen.getByText("Moving up now")).toBeTruthy();
  });

  it("go while the voiceover is paused", async () => {
    await play();
    at(2.5);
    expect(screen.getByText("Hold the line")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Pause Briefing voiceover" }),
    );
    expect(screen.queryByText("Hold the line")).toBeNull();
  });

  it("run again from the start when the voiceover loops", async () => {
    await play({ voiceoverPlayback: { loop: true } });
    expect(audio().loop).toBe(true);
    at(9);
    expect(screen.getByText("Moving up now")).toBeTruthy();
    at(0.5);
    expect(screen.queryByText("Moving up now")).toBeNull();
    at(2.5);
    expect(screen.getByText("Hold the line")).toBeTruthy();
  });

  it("are hidden by the Captions button, and stay hidden on a return", async () => {
    const view = await play();
    at(2.5);
    const button = screen.getByRole("button", { name: "Captions" });
    expect(button.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(button);
    expect(screen.queryByText("Hold the line")).toBeNull();
    expect(localStorage.getItem("coilbox.campaign.captions")).toBe("false");

    view.unmount();
    await play();
    at(2.5);
    expect(screen.queryByText("Hold the line")).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Captions" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
  });

  it("have no button for a script with no times, which keeps its Transcript", async () => {
    open({ script: [{ id: "1", speaker: "mara", text: "Hold the line" }] });
    expect(screen.queryByRole("button", { name: "Captions" })).toBeNull();
    expect(screen.getByRole("button", { name: "Transcript" })).toBeTruthy();
  });

  it("show a line with no speaker, or one the cast lacks, as text alone", async () => {
    await play({
      script: [
        { id: "1", text: "Plain words", start: 0, end: 4 },
        { id: "2", speaker: "ghost", text: "Unknown voice", start: 5 },
      ],
    });
    at(1);
    expect(screen.getByText("Plain words")).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
    expect(screen.queryByText("Commander Mara")).toBeNull();
    at(6);
    expect(screen.getByText("Unknown voice")).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
    expect(screen.queryByText("ghost")).toBeNull();
  });

  it("show a cast member with no portrait as their initials", async () => {
    await play();
    at(9);
    expect(screen.getByText("Sol Reyes")).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText("SR")).toBeTruthy();
  });

  it("start muted, and still show, when the mission asks for it", async () => {
    await play({ voiceoverPlayback: { muted: true } });
    expect(audio().muted).toBe(true);
    at(2.5);
    expect(screen.getByText("Hold the line")).toBeTruthy();
  });
});

describe("a speaker's initials", () => {
  it.each([
    ["Commander Mara", "CM"],
    ["Mara", "M"],
    ["  Sol   Reyes  ", "SR"],
    ["Ada Grace King", "AK"],
    ["", ""],
  ])("for %j are %j", (name, expected) => {
    expect(initials(name)).toBe(expected);
  });
});

describe("the transcript", () => {
  it("lists every line with text in a drawer, and skips blank ones", async () => {
    open({
      script: [
        ...script,
        { id: "3", text: "   " },
        { id: "4", text: "No speaker here" },
      ],
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Transcript" }));
    const drawer = screen.getByRole("dialog");
    const items = within(drawer).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual([
      expect.stringContaining("Hold the line"),
      expect.stringContaining("Moving up now"),
      "No speaker here",
    ]);
    expect(within(drawer).getByText("Commander Mara")).toBeTruthy();
  });

  it("is there when the mission has no voiceover", () => {
    open({ voiceover: undefined });
    expect(audio()).toBeNull();
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.getByRole("button", { name: "Transcript" })).toBeTruthy();
  });

  it("is not offered for a script with no text", () => {
    open({ voiceover: undefined, script: [{ id: "1", text: " " }] });
    expect(screen.queryByRole("button", { name: "Transcript" })).toBeNull();
  });
});

describe("starting the sound", () => {
  it("is left to the player when autoplay is off", async () => {
    open({});
    await act(async () => {});
    expect(h.calls).not.toContain("play");
    expect(audio().muted).toBe(false);
  });

  it("starts on arrival, with sound, when autoplay is on", async () => {
    open({ voiceoverPlayback: { autoplay: true } });
    await act(async () => {});
    expect(h.calls).toContain("play");
    expect(audio().muted).toBe(false);
    expect(
      screen.getByRole("button", { name: "Pause Briefing voiceover" }),
    ).toBeTruthy();
  });

  it("shows a Play button, and never mutes, when the webview refuses", async () => {
    h.refuse = true;
    open({ voiceoverPlayback: { autoplay: true } });
    await act(async () => {});
    const button = screen.getByRole("button", { name: "Play voiceover" });
    expect(audio().muted).toBe(false);
    expect(h.calls.filter((c) => c === "play")).toHaveLength(1);

    h.refuse = false;
    fireEvent.click(button);
    await act(async () => {});
    expect(screen.queryByRole("button", { name: "Play voiceover" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Pause Briefing voiceover" }),
    ).toBeTruthy();
  });

  it("is paused by Start, before the mission starts", async () => {
    await play();
    h.calls.length = 0;
    fireEvent.click(screen.getByRole("button", { name: "Start mission" }));
    expect(h.calls).toEqual(["pause", "start"]);
  });

  it("is paused when the briefing goes", async () => {
    const view = await play();
    h.calls.length = 0;
    view.unmount();
    expect(h.calls).toContain("pause");
  });
});

describe("a script with no briefing text", () => {
  it("is shown where the briefing would be", () => {
    open({ briefing: "" });
    expect(screen.queryByTestId("prose")).toBeNull();
    expect(screen.getByText("Hold the line")).toBeTruthy();
    expect(screen.getByText("Moving up now")).toBeTruthy();
    expect(screen.getByText("Commander Mara")).toBeTruthy();
  });

  it("is not shown beside a briefing", () => {
    open({});
    expect(screen.getByTestId("prose")).toBeTruthy();
    expect(screen.queryByText("Hold the line")).toBeNull();
  });
});

describe("the facts row", () => {
  it("is the last thing in the briefing card", () => {
    open({ briefingFacts: ["map"], objectives: ["Hold the pass"] });
    const facts = screen.getByTestId("briefing-facts");
    expect(facts.textContent).toBe("Map");
    expect(facts.parentElement?.lastElementChild).toBe(facts);
    expect(screen.getByText("Hold the pass")).toBeTruthy();
  });

  it("is not drawn when the author chose no facts", () => {
    open({});
    expect(screen.queryByTestId("briefing-facts")).toBeNull();
  });
});
