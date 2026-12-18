// @vitest-environment happy-dom
/**
 * A mission's cutscene (issue #6274): when it opens by itself, the button that
 * opens it, what closes it, its captions, and how it takes turns with the
 * voiceover. The media elements' clocks are stubbed, and animation frames are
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
  completed: [] as string[],
  run: {} as Record<string, unknown>,
  /** Whether the webview refuses to start the sound. */
  refuse: false,
  /** Everything asked of the media elements, in order, as `play:video`. */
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
          cast: [{ id: "mara", name: "Commander Mara", colour: "200 80% 50%" }],
        },
        source: "local",
      },
    ],
    loading: false,
  }),
  useCampaignProgress: () => ({
    progress: readProgressFile(
      JSON.stringify({
        campaigns: {
          c1: { completedMissionIds: h.completed, updatedAt: "" },
        },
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

/* Each element's clock, kept apart from happy-dom's own. */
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
const video = () => document.querySelector("video") as HTMLVideoElement;
const cutscene = () => screen.queryByRole("dialog", { name: "Intro cutscene" });
const button = (name: string) => screen.getByRole("button", { name });
const watch = () => button("Watch cutscene");

/** Move `el` to `seconds` and let one animation frame read it. */
function at(el: HTMLMediaElement, seconds: number) {
  clockOf(el).time = seconds;
  act(() => {
    const waiting = [...frames.values()];
    frames.clear();
    for (const cb of waiting) cb(0);
  });
}

/** Let promises settle, and the dialog hand focus back. */
const settle = () =>
  act(() => new Promise<void>((done) => setTimeout(done, 0)));

const auto = { cutscenePlayback: { autoplay: true } };

/* A cutscene opens by itself once per mission while coilbox runs, so every test
 * has a mission of its own. */
let missions = 0;

function page() {
  return (
    <MemoryRouter initialEntries={[`/campaign/c1/${h.mission.id}`]}>
      <Routes>
        <Route
          path="/campaign/:id/:missionId"
          element={<MissionBriefingPage />}
        />
      </Routes>
    </MemoryRouter>
  );
}

async function open(mission: Record<string, unknown> = {}) {
  missions += 1;
  h.mission = {
    id: `m${missions}`,
    title: "Second",
    briefing: "Defend the pass.",
    objectives: [],
    snapshot: { gameName: "Game 1", mapName: "Map" },
    cutscene: { kind: "file", file: "intro.mp4" },
    cutsceneScript: [
      { id: "1", speaker: "mara", text: "They are here", start: 2, end: 5 },
      { id: "2", text: "Go now", start: 8 },
    ],
    ...mission,
  };
  const view = render(page());
  await settle();
  return view;
}

const voiced = {
  voiceover: { kind: "file", file: "vo.mp3" },
  script: [{ id: "v", text: "Hold the line", start: 0 }],
};

beforeEach(() => {
  h.refuse = false;
  h.calls = [];
  h.completed = [];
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
    h.calls.push(`play:${this.localName}`);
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
    h.calls.push(`pause:${this.localName}`);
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

describe("opening by itself", () => {
  it("opens and plays, with sound, when the mission asks for it", async () => {
    await open(auto);
    expect(cutscene()).toBeTruthy();
    expect(video().getAttribute("src")).toBe("url:intro.mp4");
    expect(h.calls).toContain("play:video");
    expect(video().muted).toBe(false);
  });

  it("does not when autoplay is off", async () => {
    await open();
    expect(cutscene()).toBeNull();
    expect(video()).toBeNull();
  });

  it("does not when the playthrough has completed the mission", async () => {
    h.completed = [`m${missions + 1}`];
    await open(auto);
    expect(cutscene()).toBeNull();
  });

  it("does not a second time", async () => {
    const view = await open(auto);
    view.unmount();
    render(page());
    await settle();
    expect(cutscene()).toBeNull();
  });

  it("does not after the button has opened it", async () => {
    const view = await open();
    fireEvent.click(watch());
    view.unmount();
    h.mission = { ...h.mission, ...auto };
    render(page());
    await settle();
    expect(cutscene()).toBeNull();
  });

  it("waits for the installed content to be read", async () => {
    h.run.scanLoading = true;
    const view = await open(auto);
    expect(cutscene()).toBeNull();
    h.run = { ...h.run, scanLoading: false };
    view.rerender(page());
    await settle();
    expect(cutscene()).toBeTruthy();
  });
});

describe("the Watch cutscene button", () => {
  it("opens it for a mission already complete, and plays", async () => {
    h.completed = [`m${missions + 1}`];
    await open();
    fireEvent.click(watch());
    await settle();
    expect(cutscene()).toBeTruthy();
    expect(h.calls).toContain("play:video");
  });

  it("pauses a playing voiceover, which does not start again", async () => {
    await open({ ...voiced, voiceoverPlayback: { autoplay: true } });
    expect(audio().paused).toBe(false);
    fireEvent.click(watch());
    await settle();
    expect(audio().paused).toBe(true);
    h.calls = [];
    fireEvent.click(button("Skip"));
    await settle();
    expect(h.calls).not.toContain("play:audio");
    expect(audio().paused).toBe(true);
  });

  it("is not there without a cutscene", async () => {
    await open({ cutscene: undefined, ...auto });
    expect(cutscene()).toBeNull();
    expect(screen.queryByRole("button", { name: "Watch cutscene" })).toBeNull();
  });
});

describe("closing it", () => {
  async function closedBy(close: () => void) {
    await open(auto);
    close();
    await settle();
    expect(cutscene()).toBeNull();
    expect(video()).toBeNull();
    expect(screen.getByTestId("prose").textContent).toBe("Defend the pass.");
    expect(document.activeElement).toBe(watch());
  }

  it("by Skip", () =>
    closedBy(() => {
      fireEvent.click(button("Skip"));
    }));

  it("by Esc", () =>
    closedBy(() => {
      fireEvent.keyDown(document.activeElement ?? document.body, {
        key: "Escape",
      });
    }));

  it("by the video ending", () =>
    closedBy(() => {
      fireEvent.ended(video());
    }));

  it("starts with focus on Skip", async () => {
    await open(auto);
    expect(document.activeElement).toBe(button("Skip"));
  });
});

describe("the controls", () => {
  it("pause, play and mute", async () => {
    await open(auto);
    fireEvent.click(button("Pause Intro cutscene"));
    expect(video().paused).toBe(true);
    fireEvent.click(button("Play Intro cutscene"));
    await settle();
    expect(video().paused).toBe(false);
    fireEvent.click(button("Mute Intro cutscene"));
    expect(video().muted).toBe(true);
    expect(button("Unmute Intro cutscene")).toBeTruthy();
  });

  it("have a progress bar", async () => {
    await open(auto);
    expect(
      screen.getByRole("slider", { name: "Seek Intro cutscene" }),
    ).toBeTruthy();
  });
});

describe("the captions", () => {
  it("show each line at its start, with its speaker, and not in a gap", async () => {
    await open(auto);
    const shown = () => within(cutscene() as HTMLElement);
    at(video(), 1);
    expect(shown().queryByText("They are here")).toBeNull();
    at(video(), 2);
    expect(shown().getByText("They are here")).toBeTruthy();
    expect(shown().getByText("Commander Mara")).toBeTruthy();
    at(video(), 6);
    expect(shown().queryByText("They are here")).toBeNull();
    expect(shown().queryByText("Go now")).toBeNull();
  });

  it("share the voiceover's Captions switch", async () => {
    await open({ ...voiced, ...auto });
    at(video(), 2);
    fireEvent.click(button("Captions"));
    expect(screen.queryByText("They are here")).toBeNull();
    fireEvent.click(button("Skip"));
    await settle();
    expect(button("Captions").getAttribute("aria-pressed")).toBe("false");
  });

  it("have no switch when the cutscene's script has no times", async () => {
    await open({ ...auto, cutsceneScript: [{ id: "1", text: "Words" }] });
    expect(screen.queryByRole("button", { name: "Captions" })).toBeNull();
  });
});

describe("a webview that refuses to start the sound", () => {
  it("shows a Play button over the video, and never mutes it", async () => {
    h.refuse = true;
    await open(auto);
    const play = button("Play cutscene");
    expect(video().muted).toBe(false);
    expect(h.calls.filter((c) => c === "play:video")).toHaveLength(1);

    h.refuse = false;
    fireEvent.click(play);
    await settle();
    expect(video().paused).toBe(false);
    expect(screen.queryByRole("button", { name: "Play cutscene" })).toBeNull();
  });
});

describe("a voiceover set to autoplay", () => {
  it("waits for a cutscene that opened by itself", async () => {
    await open({ ...voiced, ...auto, voiceoverPlayback: { autoplay: true } });
    expect(h.calls).not.toContain("play:audio");
    fireEvent.ended(video());
    await settle();
    expect(h.calls).toContain("play:audio");
    expect(audio().paused).toBe(false);
  });
});

describe("the briefing card", () => {
  it("has no video of its own", async () => {
    await open();
    expect(video()).toBeNull();
  });
});
