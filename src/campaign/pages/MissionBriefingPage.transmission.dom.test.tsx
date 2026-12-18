// @vitest-environment happy-dom
/**
 * The Transmission briefing layout (issue #6271): how its lines arrive with a
 * timed voiceover, an untimed one and none, who speaks them, Skip briefing, and
 * the keys that move a paced briefing on. The audio element's clock is stubbed,
 * and animation frames are turned by hand.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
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
const timed = [
  { id: "1", speaker: "mara", text: "Hold the line", start: 2, end: 5 },
  { id: "2", speaker: "sol", text: "Moving up now", start: 8, end: 10 },
];
const untimed = [
  { id: "1", speaker: "mara", text: "Hold the line" },
  { id: "2", speaker: "sol", text: "Moving up now" },
  { id: "3", text: "Good luck" },
];

function open(mission: Record<string, unknown>, cast: unknown = [mara, sol]) {
  h.mission = {
    id: "m1",
    title: "Second",
    briefing: "Defend the pass.",
    objectives: ["Hold the pass", "  ", "Keep the beacon"],
    snapshot: { gameName: "Game 1", mapName: "Map" },
    briefingLayout: "transmission",
    voiceover,
    script: timed,
    ...mission,
  };
  h.cast = cast;
  return render(
    <MemoryRouter initialEntries={["/campaign/c1/m1"]}>
      <Routes>
        <Route
          path="/campaign/:id/:missionId"
          element={<MissionBriefingPage />}
        />
      </Routes>
    </MemoryRouter>,
  );
}

/** Open the briefing and press its Play button. */
async function play(mission: Record<string, unknown> = {}) {
  const view = open(mission);
  await act(async () => {});
  fireEvent.click(
    screen.getByRole("button", { name: "Play Briefing voiceover" }),
  );
  await act(async () => {});
  return view;
}

/** A briefing with no voiceover, whose lines the player moves through. */
const paced = (mission: Record<string, unknown> = {}) =>
  open({ voiceover: undefined, script: untimed, ...mission });

const line = () => screen.getByTestId("transmission-line");
const count = () => screen.getByTestId("transmission-count").textContent;
const key = (name: string, target: Element = document.body) =>
  fireEvent.keyDown(target, { key: name });
const start = () => screen.getByRole("button", { name: "Start mission" });
const skipButton = () =>
  screen.getByRole("button", {
    name: "Skip briefing",
  }) as HTMLButtonElement;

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

describe("a voiced briefing with a timed script", () => {
  it("shows the first line, and who speaks it, before the voice reaches it", async () => {
    open({});
    await act(async () => {});
    expect(screen.getByText("Hold the line")).toBeTruthy();
    expect(screen.getByText("Commander Mara")).toBeTruthy();
    expect(screen.queryByText("Moving up now")).toBeNull();
  });

  it("still shows the first line when the webview refuses autoplay", async () => {
    h.refuse = true;
    open({ voiceoverPlayback: { autoplay: true } });
    await act(async () => {});
    expect(screen.getByRole("button", { name: "Play voiceover" })).toBeTruthy();
    expect(screen.getByText("Hold the line")).toBeTruthy();
  });

  it("changes line with the voice", async () => {
    await play();
    at(2.5);
    expect(screen.getByText("Hold the line")).toBeTruthy();
    at(9);
    expect(screen.getByText("Moving up now")).toBeTruthy();
    expect(screen.queryByText("Hold the line")).toBeNull();
  });

  it("keeps the last line through a pause between lines", async () => {
    await play();
    at(2.5);
    at(6);
    expect(screen.getByText("Hold the line")).toBeTruthy();
    expect(screen.queryByText("Moving up now")).toBeNull();
  });

  it("keeps the last line when the briefing ends", async () => {
    await play();
    at(9);
    at(12);
    expect(screen.getByText("Moving up now")).toBeTruthy();
  });

  it("changes the name and portrait with the speaker", async () => {
    await play();
    at(2.5);
    expect(screen.getByText("Commander Mara")).toBeTruthy();
    expect(document.querySelector("img")?.getAttribute("src")).toBe(
      "url:mara.png",
    );
    at(9);
    expect(screen.getByText("Sol Reyes")).toBeTruthy();
    expect(screen.queryByText("Commander Mara")).toBeNull();
    // Sol has no portrait, so the picture goes and the initials come.
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText("SR")).toBeTruthy();
  });

  it("shows a line with no speaker as text alone", async () => {
    await play({
      script: [{ id: "1", text: "Plain words", start: 0, end: 4 }],
    });
    at(1);
    expect(screen.getByText("Plain words")).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
    expect(line().querySelector("span")).toBeNull();
  });

  it("is not read out while the voice plays", async () => {
    await play();
    expect(line().getAttribute("aria-live")).toBe("off");
  });

  it("cross-fades between lines, and only when motion is allowed", async () => {
    await play();
    const fade = line().firstElementChild?.className ?? "";
    expect(fade).toContain("motion-safe:animate-in");
    expect(fade).toContain("motion-safe:fade-in-0");
    expect(fade.split(" ").filter((c) => c.startsWith("fade-in"))).toEqual([]);
  });

  it("is not hidden by turning the captions off", async () => {
    localStorage.setItem("coilbox.campaign.captions", "false");
    await play();
    at(2.5);
    expect(screen.getByText("Hold the line")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Captions" })).toBeNull();
  });

  it("keeps the Transcript link", async () => {
    open({});
    expect(screen.getByRole("button", { name: "Transcript" })).toBeTruthy();
  });
});

describe("a voiced briefing with a script that is not timed", () => {
  it("lists every line with its speaker, and no clock moves them", async () => {
    open({ script: untimed });
    await act(async () => {});
    fireEvent.click(
      screen.getByRole("button", { name: "Play Briefing voiceover" }),
    );
    await act(async () => {});
    const list = screen.getByTestId("transmission-lines");
    expect(list.textContent).toContain("Hold the line");
    expect(list.textContent).toContain("Moving up now");
    expect(list.textContent).toContain("Good luck");
    expect(list.textContent).toContain("Commander Mara");
    expect(list.textContent).toContain("Sol Reyes");
    const before = list.textContent;
    at(30);
    expect(screen.getByTestId("transmission-lines").textContent).toBe(before);
    expect(list.getAttribute("aria-live")).toBe("off");
  });

  it("has no Back, Next or count", () => {
    open({ script: untimed });
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    expect(screen.queryByTestId("transmission-count")).toBeNull();
  });
});

describe("a briefing with no voiceover", () => {
  it("shows the first line and where the player is", () => {
    paced();
    expect(screen.getByText("Hold the line")).toBeTruthy();
    expect(screen.queryByText("Moving up now")).toBeNull();
    expect(count()).toBe("1 of 3");
    expect(audio()).toBeNull();
  });

  it("moves on with Next and back with Back", () => {
    paced();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Moving up now")).toBeTruthy();
    expect(screen.getByText("Sol Reyes")).toBeTruthy();
    expect(count()).toBe("2 of 3");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByText("Hold the line")).toBeTruthy();
    expect(count()).toBe("1 of 3");
  });

  it("disables Back on the first line and Next on the last", () => {
    paced();
    const back = screen.getByRole("button", { name: "Back" });
    const next = screen.getByRole("button", { name: "Next" });
    expect((back as HTMLButtonElement).disabled).toBe(true);
    expect((next as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(next);
    fireEvent.click(next);
    expect(count()).toBe("3 of 3");
    expect((back as HTMLButtonElement).disabled).toBe(false);
    expect((next as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Good luck")).toBeTruthy();
  });

  it("moves on with Space and with Enter, and stops at the last line", () => {
    paced();
    key(" ");
    expect(count()).toBe("2 of 3");
    key("Enter");
    expect(count()).toBe("3 of 3");
    key(" ");
    expect(count()).toBe("3 of 3");
  });

  it("keeps Space from scrolling the page when it moves a line", () => {
    paced();
    expect(fireEvent.keyDown(document.body, { key: " " })).toBe(false);
  });

  it("scrolls a line too long for its box, from the top of each line", () => {
    paced();
    const scroller = () => line().firstElementChild as HTMLElement;
    expect(line().className).toContain("flex-col");
    expect(scroller().className).toContain("overflow-y-auto");
    expect(scroller().className).toContain("min-h-0");
    // A new element for each line, so the last one's scroll position is gone.
    const first = scroller();
    key(" ");
    expect(scroller()).not.toBe(first);
  });

  it("is read out politely as the player moves", () => {
    paced();
    expect(line().getAttribute("aria-live")).toBe("polite");
  });

  it("leaves Enter on the focused Start button to Start", () => {
    paced();
    start().focus();
    key("Enter", start());
    expect(count()).toBe("1 of 3");
  });

  it("leaves Space on a focused Back button to that button", () => {
    paced();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    const back = screen.getByRole("button", { name: "Back" });
    back.focus();
    key(" ", back);
    expect(count()).toBe("2 of 3");
  });

  it("leaves Space typed in an input alone", () => {
    paced();
    const input = document.body.appendChild(document.createElement("input"));
    key(" ", input);
    expect(count()).toBe("1 of 3");
    input.remove();
  });

  it("leaves a key pressed with a modifier alone", () => {
    paced();
    fireEvent.keyDown(document.body, { key: "Enter", ctrlKey: true });
    fireEvent.keyDown(document.body, { key: " ", metaKey: true });
    expect(count()).toBe("1 of 3");
  });

  it("hands focus to Back when Next reaches the last line", () => {
    paced();
    const next = screen.getByRole("button", { name: "Next" });
    next.focus();
    fireEvent.click(next);
    fireEvent.click(next);
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Back" }),
    );
  });

  it("keeps the Transcript link", () => {
    paced();
    expect(screen.getByRole("button", { name: "Transcript" })).toBeTruthy();
  });

  it("shows a line with no speaker as text alone", () => {
    paced({ script: [{ id: "1", text: "Plain words" }] });
    expect(screen.getByText("Plain words")).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
  });

  it("skips a line of only spaces", () => {
    paced({
      script: [
        { id: "1", text: "First" },
        { id: "2", text: "   " },
        { id: "3", text: "Second" },
      ],
    });
    expect(count()).toBe("1 of 2");
  });
});

describe("what every Transmission briefing shows", () => {
  it("draws the title and objectives, and not the briefing text", () => {
    open({});
    expect(screen.getByRole("heading", { name: "Second" })).toBeTruthy();
    expect(screen.getByText("Hold the pass")).toBeTruthy();
    expect(screen.getByText("Keep the beacon")).toBeTruthy();
    expect(document.querySelectorAll("aside li")).toHaveLength(2);
    expect(screen.queryByTestId("prose")).toBeNull();
  });

  it("draws the card for a script with only blank lines", () => {
    open({ script: [{ id: "1", text: "   " }] });
    expect(screen.queryByTestId("transmission-line")).toBeNull();
    expect(screen.getByTestId("prose").textContent).toBe("Defend the pass.");
    expect(screen.queryByRole("button", { name: "Skip briefing" })).toBeNull();
  });

  it("lets Start work from the first line in every mode", () => {
    for (const mission of [
      {},
      { script: untimed },
      { voiceover: undefined, script: untimed },
    ]) {
      const view = open(mission);
      expect((start() as HTMLButtonElement).disabled).toBe(false);
      fireEvent.click(start());
      view.unmount();
    }
    expect(h.calls.filter((c) => c === "start")).toHaveLength(3);
  });
});

describe("Skip briefing", () => {
  it("is offered in every mode", () => {
    for (const mission of [
      {},
      { script: untimed },
      { voiceover: undefined, script: untimed },
    ]) {
      const view = open(mission);
      expect(skipButton()).toBeTruthy();
      view.unmount();
    }
  });

  it("pauses the voice and shows the last line of a timed script", async () => {
    await play();
    at(2.5);
    h.calls.length = 0;
    fireEvent.click(skipButton());
    expect(h.calls).toContain("pause");
    expect(audio().paused).toBe(true);
    expect(screen.getByText("Moving up now")).toBeTruthy();
    expect(screen.getByText("Sol Reyes")).toBeTruthy();
    // Playing again carries on from that line, not from the beginning.
    expect(audio().currentTime).toBe(8);
  });

  it("jumps a paced briefing to its last line", () => {
    paced();
    fireEvent.click(skipButton());
    expect(screen.getByText("Good luck")).toBeTruthy();
    expect(count()).toBe("3 of 3");
  });

  it("stops the voice of a listed briefing", async () => {
    open({ script: untimed });
    await act(async () => {});
    expect(skipButton().disabled).toBe(true);
    fireEvent.click(
      screen.getByRole("button", { name: "Play Briefing voiceover" }),
    );
    await act(async () => {});
    expect(skipButton().disabled).toBe(false);
    fireEvent.click(skipButton());
    expect(audio().paused).toBe(true);
  });

  it("moves focus to Start, because it disables itself", () => {
    paced();
    skipButton().focus();
    fireEvent.click(skipButton());
    expect(skipButton().disabled).toBe(true);
    expect(document.activeElement).toBe(start());
  });

  it("moves focus to Battle history when Start is not available", () => {
    h.run.canStart = false;
    paced();
    skipButton().focus();
    fireEvent.click(skipButton());
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Battle history" }),
    );
  });

  it("does not start the mission", () => {
    paced();
    fireEvent.click(skipButton());
    expect(h.calls).not.toContain("start");
  });

  it("is off once the last line is showing and nothing is playing", async () => {
    await play();
    at(9);
    // The last line is up, but the voice is still going.
    expect(skipButton().disabled).toBe(false);
    fireEvent.click(skipButton());
    expect(skipButton().disabled).toBe(true);
  });
});

describe("the other layouts", () => {
  it("have no Skip briefing", () => {
    open({ briefingLayout: "dossier" });
    expect(screen.queryByRole("button", { name: "Skip briefing" })).toBeNull();
  });

  it("do not move on with Space", () => {
    open({ briefingLayout: "dossier", voiceover: undefined, script: untimed });
    key(" ");
    expect(screen.queryByTestId("transmission-count")).toBeNull();
  });
});
