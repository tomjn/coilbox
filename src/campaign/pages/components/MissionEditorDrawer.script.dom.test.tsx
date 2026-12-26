// @vitest-environment happy-dom
/**
 * The script editor, the caption import and the per mission briefing settings
 * in the mission editor (issue #6273). What is asserted is what the drawer
 * hands to the page, and what an author sees before anything is written.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { open, campaignImport } = vi.hoisted(() => ({
  open: vi.fn(async (): Promise<string | null> => "/captions/intro.vtt"),
  campaignImport: vi.fn(async (_args: { src: string }) => ({ json: "" })),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open }));
vi.mock("../../bindings", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../../bindings")),
  campaignImport,
}));

// A stored file resolves to an address, so the previews are on screen.
vi.mock("../../panorama", () => ({
  useCampaignImage: (_id: string, ref?: unknown) =>
    ref ? "coilbox://localhost/media/c1/clip" : null,
}));
vi.mock("@/content/useGameUnits", () => ({
  useGameUnits: () => ({ units: [], factions: [], loading: false }),
}));
vi.mock("../../../content/pages/components/UnitPicker", () => ({
  UnitGameProvider: ({ children }: { children: React.ReactNode }) => children,
  UnitPickerButton: () => null,
}));
vi.mock("./MissionMapPreview", () => ({
  MissionMapBackground: () => null,
  MissionMapSideGraphic: () => null,
}));
vi.mock("./MissionUnitPreview", () => ({
  MissionUnitBackground: () => null,
  MissionUnitSideGraphic: () => null,
}));
vi.mock("./PanoramaScroller", () => ({ PanoramaScroller: () => null }));
vi.mock("./MissionScenarioField", () => ({ MissionScenarioField: () => null }));
vi.mock("./ArchiveMediaImportButton", () => ({
  ArchiveMediaImportButton: () => null,
}));
vi.mock("./UnitRestrictions", () => ({ UnitRestrictions: () => null }));
vi.mock("./useMissionUnit", () => ({ useMissionUnit: () => ({}) }));
vi.mock("../../../conquest/handmade/useHandmadeMaps", () => ({
  useHandmadeMap: () => ({ loading: false, result: undefined }),
}));
// The selects as native ones, which take the same props.
vi.mock("@/components/OptionSelect", () => ({
  OptionSelect: ({
    id,
    ariaLabel,
    value,
    onValueChange,
    options,
  }: {
    id?: string;
    ariaLabel?: string;
    value: string;
    onValueChange: (v: string) => void;
    options: { value: string; label: string }[];
  }) => (
    <select
      id={id}
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onValueChange(e.target.value)}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));

import { DrawerHost, DrawerProvider, useDrawer } from "@picoframe/frame";
import { useEffect } from "react";
import { newScenario } from "@/scenario/create";
import type {
  BriefingLine,
  Campaign,
  CampaignMission,
  CastMember,
} from "../../model";
import { MissionEditorDrawer } from "./MissionEditorDrawer";

function mission(over: Partial<CampaignMission> = {}): CampaignMission {
  return {
    id: "m1",
    title: "Beachhead",
    briefing: "",
    objectives: [],
    snapshot: newScenario("Beachhead").setup,
    disabledUnits: [],
    skippable: false,
    ...over,
  };
}

const vale: CastMember = { id: "vale", name: "Commander Vale" };
const ops: CastMember = { id: "ops", name: "Ops" };

function campaignOf(over: Partial<Campaign> = {}): Campaign {
  return {
    schemaVersion: 1,
    id: "c1",
    type: "ta",
    title: "Landfall",
    description: "",
    missions: [],
    cast: [vale, ops],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...over,
  };
}

function line(over: Partial<BriefingLine> & { id: string }): BriefingLine {
  return { text: "", ...over };
}

type Save = (mission: CampaignMission) => Promise<void>;
type SaveCast = (
  mission: CampaignMission,
  added: CastMember[],
) => Promise<void>;

function Opener({
  m,
  campaign,
  onSave,
  onSaveCast,
}: {
  m: CampaignMission;
  campaign: Campaign;
  onSave: Save;
  onSaveCast: SaveCast;
}) {
  const { open: openDrawer } = useDrawer();
  useEffect(() => {
    openDrawer({
      title: "Edit mission",
      content: (
        <MissionEditorDrawer
          campaignId="c1"
          mission={m}
          campaign={campaign}
          onSave={onSave}
          onSaveCast={onSaveCast}
        />
      ),
    });
  }, [openDrawer, m, campaign, onSave, onSaveCast]);
  return null;
}

/** Open the drawer, with the Presentation group open. */
function openDrawer(
  m: CampaignMission,
  over: {
    campaign?: Campaign;
    onSave?: Save;
    onSaveCast?: SaveCast;
  } = {},
) {
  const saves: CampaignMission[] = [];
  const casts: { mission: CampaignMission; added: CastMember[] }[] = [];
  const onSave: Save =
    over.onSave ??
    (async (saved) => {
      saves.push(saved);
    });
  const onSaveCast: SaveCast =
    over.onSaveCast ??
    (async (saved, added) => {
      casts.push({ mission: saved, added });
    });
  const campaign = over.campaign ?? campaignOf();
  render(
    <DrawerProvider>
      <Opener
        m={m}
        campaign={campaign}
        onSave={onSave}
        onSaveCast={onSaveCast}
      />
      <DrawerHost />
    </DrawerProvider>,
  );
  const trigger = screen.getByRole("button", { name: /^Presentation/ });
  if (trigger.getAttribute("data-state") === "closed") fireEvent.click(trigger);
  return { saves, casts };
}

/** The editor for one of the two scripts. */
function editor(name: "Voiceover script" | "Cutscene script"): HTMLElement {
  const heading = screen.getByText(name);
  const root = heading.parentElement;
  if (!root) throw new Error(`no ${name} editor`);
  return root;
}

const voiceoverScript = () => editor("Voiceover script");

const WEBVTT = [
  "WEBVTT",
  "",
  "00:00:05.000 --> 00:00:07.000",
  "<v Commander Vale>Second line.",
  "",
  "00:00:01.000 --> 00:00:03.500",
  "<v commander vale>First line.",
  "",
  "00:00:08.000 --> 00:00:09.000",
  "<v Quartermaster>Third line.",
  "",
].join("\n");

/** Pick a caption file whose text is `text`. */
async function importFile(root: HTMLElement, text: string) {
  campaignImport.mockResolvedValueOnce({ json: text });
  fireEvent.click(
    within(root).getByRole("button", { name: "Import captions" }),
  );
  await waitFor(() => expect(campaignImport).toHaveBeenCalled());
}

beforeEach(() => {
  open.mockClear();
  campaignImport.mockClear();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("a script's lines", () => {
  it("adds a line with a speaker and text, and saves it", async () => {
    const { saves } = openDrawer(mission());

    fireEvent.click(
      within(voiceoverScript()).getByRole("button", { name: "Add line" }),
    );
    await waitFor(() => expect(saves.at(-1)?.script).toHaveLength(1));
    const added = saves.at(-1)?.script?.[0];
    expect(added?.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(added?.text).toBe("");

    fireEvent.change(screen.getByLabelText("Speaker of line 1"), {
      target: { value: "cast:vale" },
    });
    const text = screen.getByLabelText("Text of line 1");
    fireEvent.change(text, { target: { value: "Hold the beach." } });
    fireEvent.blur(text);

    await waitFor(() =>
      expect(saves.at(-1)?.script?.[0]).toMatchObject({
        id: added?.id,
        speaker: "vale",
        text: "Hold the beach.",
      }),
    );
  });

  it("keeps a line with no text when the mission is saved", async () => {
    const { saves } = openDrawer(mission());
    const add = within(voiceoverScript()).getByRole("button", {
      name: "Add line",
    });

    fireEvent.click(add);
    fireEvent.click(add);
    await waitFor(() => expect(saves.at(-1)?.script).toHaveLength(2));
    const title = screen.getByLabelText("Title");
    fireEvent.change(title, { target: { value: "Beachhead 2" } });
    fireEvent.blur(title);

    await waitFor(() => expect(saves.at(-1)?.title).toBe("Beachhead 2"));
    expect(saves.at(-1)?.script?.map((l) => l.text)).toEqual(["", ""]);
  });

  it("treats a line of only spaces as a line, and does not trim it away", async () => {
    const { saves } = openDrawer(
      mission({ script: [line({ id: "a", text: "x" })] }),
    );

    const text = screen.getByLabelText("Text of line 1");
    fireEvent.change(text, { target: { value: "   " } });
    fireEvent.blur(text);

    await waitFor(() => expect(saves.at(-1)?.script?.[0].text).toBe("   "));
  });

  it("reorders lines with the arrows and removes one", async () => {
    const { saves } = openDrawer(
      mission({
        script: [
          line({ id: "a", text: "one" }),
          line({ id: "b", text: "two" }),
          line({ id: "c", text: "three" }),
        ],
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Move line 1 down" }));
    await waitFor(() =>
      expect(saves.at(-1)?.script?.map((l) => l.id)).toEqual(["b", "a", "c"]),
    );
    fireEvent.click(screen.getByRole("button", { name: "Move line 3 up" }));
    await waitFor(() =>
      expect(saves.at(-1)?.script?.map((l) => l.id)).toEqual(["b", "c", "a"]),
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove line 2" }));
    await waitFor(() =>
      expect(saves.at(-1)?.script?.map((l) => l.id)).toEqual(["b", "a"]),
    );
  });

  // The arrow just pressed is disabled at the end of the list, so the focus
  // has to go somewhere, and never to a button that deletes (issue #6770).
  it("moves the focus to the other arrow at either end of the list", async () => {
    openDrawer(
      mission({
        script: [
          line({ id: "a", text: "one" }),
          line({ id: "b", text: "two" }),
        ],
      }),
    );
    const focused = () => document.activeElement?.getAttribute("aria-label");

    fireEvent.click(screen.getByRole("button", { name: "Move line 1 down" }));
    await waitFor(() => expect(focused()).toBe("Move line 2 up"));

    fireEvent.click(screen.getByRole("button", { name: "Move line 2 up" }));
    await waitFor(() => expect(focused()).toBe("Move line 1 down"));
  });

  it("takes the script off the mission when its last line is removed", async () => {
    const { saves } = openDrawer(
      mission({ script: [line({ id: "a", text: "one" })] }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove line 1" }));

    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]).not.toHaveProperty("script", expect.anything());
  });

  it("lists the cast and No speaker, and keeps a speaker the cast has lost", async () => {
    const { saves } = openDrawer(
      mission({ script: [line({ id: "a", text: "one", speaker: "gone" })] }),
    );

    const select = screen.getByLabelText("Speaker of line 1");
    expect(
      [...select.querySelectorAll("option")].map((o) => o.textContent),
    ).toEqual(["No speaker", "Commander Vale", "Ops"]);
    expect((select as HTMLSelectElement).value).toBe("none");
    // Showing "No speaker" is not an edit: the id stays until the author
    // changes it.
    const text = screen.getByLabelText("Text of line 1");
    fireEvent.change(text, { target: { value: "one!" } });
    fireEvent.blur(text);
    await waitFor(() => expect(saves.at(-1)?.script?.[0].speaker).toBe("gone"));
  });
});

describe("a line's start time", () => {
  it("stores what is typed as seconds", async () => {
    const { saves } = openDrawer(
      mission({ script: [line({ id: "a", text: "one" })] }),
    );

    const start = screen.getByLabelText("Start time of line 1");
    fireEvent.change(start, { target: { value: "1:04.5" } });
    fireEvent.blur(start);

    await waitFor(() => expect(saves.at(-1)?.script?.[0].start).toBe(64.5));
  });

  it("marks what is not a time invalid and stores nothing", async () => {
    const { saves } = openDrawer(
      mission({ script: [line({ id: "a", text: "one", start: 10 })] }),
    );

    const start = screen.getByLabelText("Start time of line 1");
    fireEvent.change(start, { target: { value: "1:4x" } });
    fireEvent.blur(start);

    expect(start.getAttribute("aria-invalid")).toBe("true");
    await act(async () => {});
    expect(saves).toHaveLength(0);
  });

  it("removes the start when the box is emptied", async () => {
    const { saves } = openDrawer(
      mission({ script: [line({ id: "a", text: "one", start: 10 })] }),
    );

    const start = screen.getByLabelText("Start time of line 1");
    fireEvent.change(start, { target: { value: "" } });
    fireEvent.blur(start);

    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0].script?.[0]).not.toHaveProperty("start");
  });

  it("drops an end that is no longer after the start", async () => {
    const { saves } = openDrawer(
      mission({
        script: [line({ id: "a", text: "one", start: 1, end: 3 })],
      }),
    );

    const start = screen.getByLabelText("Start time of line 1");
    fireEvent.change(start, { target: { value: "0:05" } });
    fireEvent.blur(start);

    await waitFor(() => expect(saves.at(-1)?.script?.[0].start).toBe(5));
    expect(saves.at(-1)?.script?.[0]).not.toHaveProperty("end");
  });

  it("shows an imported start to a tenth and keeps its precision until it is edited", async () => {
    const { saves } = openDrawer(
      mission({ script: [line({ id: "a", text: "one", start: 64.512 })] }),
    );

    const start = screen.getByLabelText(
      "Start time of line 1",
    ) as HTMLInputElement;
    expect(start.value).toBe("1:04.5");
    // Clicked into and out of again, and an unrelated edit to the text.
    fireEvent.focus(start);
    fireEvent.blur(start);
    const text = screen.getByLabelText("Text of line 1");
    fireEvent.change(text, { target: { value: "one, edited" } });
    fireEvent.blur(text);

    await waitFor(() =>
      expect(saves.at(-1)?.script?.[0].text).toBe("one, edited"),
    );
    expect(saves.at(-1)?.script?.[0].start).toBe(64.512);
  });

  it("sets the start from the voiceover preview with Use current time", async () => {
    const { saves } = openDrawer(
      mission({
        voiceover: { kind: "file", file: "vo.ogg" },
        script: [line({ id: "a", text: "one" })],
      }),
    );

    const audio = document.querySelector("audio");
    if (!audio) throw new Error("no voiceover preview");
    Object.defineProperty(audio, "currentTime", {
      value: 12.34,
      configurable: true,
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Use current time for line 1" }),
    );

    await waitFor(() => expect(saves.at(-1)?.script?.[0].start).toBe(12.3));
    expect(
      (screen.getByLabelText("Start time of line 1") as HTMLInputElement).value,
    ).toBe("0:12.3");
  });

  it("offers Use current time only where there is media to play", () => {
    openDrawer(
      mission({
        voiceover: { kind: "file", file: "vo.ogg" },
        script: [line({ id: "a", text: "one" })],
        cutsceneScript: [line({ id: "b", text: "two" })],
      }),
    );

    expect(
      within(editor("Voiceover script")).getByRole("button", {
        name: "Use current time for line 1",
      }),
    ).toBeTruthy();
    expect(
      within(editor("Cutscene script")).queryByRole("button", {
        name: "Use current time for line 1",
      }),
    ).toBeNull();
  });
});

describe("importing captions", () => {
  it("says what it will add first, and writes on Import in one call with the new speakers", async () => {
    const { saves, casts } = openDrawer(mission());
    const root = voiceoverScript();

    await importFile(root, WEBVTT);

    // Said before anything is written.
    const summary = await within(root).findByRole("group", {
      name: "Import captions",
    });
    expect(summary.textContent).toContain("This adds 3 lines.");
    expect(summary.textContent).toContain("New speakers: Quartermaster.");
    expect(saves).toHaveLength(0);
    expect(casts).toHaveLength(0);

    fireEvent.click(within(summary).getByRole("button", { name: "Import" }));

    await waitFor(() => expect(casts).toHaveLength(1));
    expect(saves).toHaveLength(0);
    const { mission: written, added } = casts[0];
    expect(added).toHaveLength(1);
    expect(added[0]).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      name: "Quartermaster",
    });
    // Sorted by start, a name matched without regard to case, and the new
    // member named by the line that spoke it.
    expect(written.script?.map((l) => l.text)).toEqual([
      "First line.",
      "Second line.",
      "Third line.",
    ]);
    expect(written.script?.map((l) => l.speaker)).toEqual([
      "vale",
      "vale",
      added[0].id,
    ]);
    expect(written.script?.[0]).toMatchObject({ start: 1, end: 3.5 });
    // The editors list the new member without the page's help.
    expect(
      [...screen.getByLabelText("Speaker of line 3").querySelectorAll("option")]
        .map((o) => o.textContent)
        .includes("Quartermaster"),
    ).toBe(true);
  });

  it("asks before it replaces a script that has lines, and replaces nothing on Cancel", async () => {
    const { saves, casts } = openDrawer(
      mission({
        script: [
          line({ id: "a", text: "old one" }),
          line({ id: "b", text: "old two" }),
        ],
      }),
    );
    const root = voiceoverScript();

    await importFile(root, WEBVTT);
    const summary = await within(root).findByRole("group", {
      name: "Import captions",
    });
    expect(summary.textContent).toContain(
      "It replaces the 2 lines in the script now.",
    );
    expect(screen.getByLabelText("Text of line 1")).toHaveProperty(
      "value",
      "old one",
    );

    fireEvent.click(within(summary).getByRole("button", { name: "Cancel" }));
    await act(async () => {});
    expect(saves).toHaveLength(0);
    expect(casts).toHaveLength(0);
    expect(screen.getByLabelText("Text of line 1")).toHaveProperty(
      "value",
      "old one",
    );

    await importFile(root, WEBVTT);
    fireEvent.click(
      within(
        await within(root).findByRole("group", { name: "Import captions" }),
      ).getByRole("button", { name: "Import" }),
    );
    await waitFor(() => expect(casts).toHaveLength(1));
    expect(casts[0].mission.script?.map((l) => l.text)).toEqual([
      "First line.",
      "Second line.",
      "Third line.",
    ]);
  });

  it("writes through the plain save when no speaker is new", async () => {
    const { saves, casts } = openDrawer(mission());
    const root = voiceoverScript();

    await importFile(
      root,
      "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<v OPS>Hello.\n",
    );
    fireEvent.click(
      within(
        await within(root).findByRole("group", { name: "Import captions" }),
      ).getByRole("button", { name: "Import" }),
    );

    await waitFor(() => expect(saves).toHaveLength(1));
    expect(casts).toHaveLength(0);
    expect(saves[0].script?.[0].speaker).toBe("ops");
  });

  it("refuses a file with no cue, says so, and leaves the script as it was", async () => {
    const { saves, casts } = openDrawer(
      mission({ script: [line({ id: "a", text: "keep me" })] }),
    );
    const root = voiceoverScript();

    await importFile(root, "WEBVTT\n\nNOTE nothing here\n");

    expect(await within(root).findByRole("alert")).toHaveProperty(
      "textContent",
      "No captions found in this file.",
    );
    expect(within(root).queryByRole("group")).toBeNull();
    await act(async () => {});
    expect(saves).toHaveLength(0);
    expect(casts).toHaveLength(0);
    expect(screen.getByLabelText("Text of line 1")).toHaveProperty(
      "value",
      "keep me",
    );
  });

  it("says so when the file cannot be read, in the words of captions", async () => {
    openDrawer(mission());
    const root = voiceoverScript();
    campaignImport.mockRejectedValueOnce(
      new Error("could not read campaign import: gone"),
    );

    fireEvent.click(
      within(root).getByRole("button", { name: "Import captions" }),
    );

    expect((await within(root).findByRole("alert")).textContent).toBe(
      "Could not read this caption file.",
    );
  });

  it("does nothing when the file picker is dismissed", async () => {
    const { saves } = openDrawer(mission());
    open.mockResolvedValueOnce(null);

    fireEvent.click(
      within(voiceoverScript()).getByRole("button", {
        name: "Import captions",
      }),
    );
    await act(async () => {});

    expect(campaignImport).not.toHaveBeenCalled();
    expect(saves).toHaveLength(0);
  });

  it("does not add a speaker twice when a second import names them again", async () => {
    const { saves, casts } = openDrawer(mission());
    const root = voiceoverScript();
    const file =
      "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<v Quartermaster>Hi.\n";
    const importIt = async () => {
      await importFile(root, file);
      fireEvent.click(
        within(
          await within(root).findByRole("group", { name: "Import captions" }),
        ).getByRole("button", { name: "Import" }),
      );
    };

    await importIt();
    await waitFor(() => expect(casts).toHaveLength(1));
    await importIt();

    await waitFor(() => expect(saves).toHaveLength(1));
    expect(casts).toHaveLength(1);
    expect(saves[0].script?.[0].speaker).toBe(casts[0].added[0].id);
  });

  it("sends the new speakers again with the next write when the first did not land", async () => {
    const calls: { mission: CampaignMission; added: CastMember[] }[] = [];
    let refuse = true;
    const { saves } = openDrawer(mission(), {
      onSaveCast: async (saved, added) => {
        calls.push({ mission: saved, added });
        if (refuse) throw new Error("disk full");
      },
    });
    const root = voiceoverScript();

    await importFile(root, WEBVTT);
    fireEvent.click(
      within(
        await within(root).findByRole("group", { name: "Import captions" }),
      ).getByRole("button", { name: "Import" }),
    );
    await waitFor(() => expect(calls).toHaveLength(1));

    refuse = false;
    const title = screen.getByLabelText("Title");
    fireEvent.change(title, { target: { value: "Beachhead 2" } });
    fireEvent.blur(title);

    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].added.map((m) => m.name)).toEqual(["Quartermaster"]);
    expect(calls[1].mission.title).toBe("Beachhead 2");

    // Once it lands, later writes are plain saves.
    const again = screen.getByLabelText("Title");
    fireEvent.change(again, { target: { value: "Beachhead 3" } });
    fireEvent.blur(again);
    await waitFor(() => expect(saves.at(-1)?.title).toBe("Beachhead 3"));
    expect(calls).toHaveLength(2);
  });

  it("imports into the cutscene script on its own editor", async () => {
    const { saves } = openDrawer(
      mission({ script: [line({ id: "a", text: "voice" })] }),
    );
    const root = editor("Cutscene script");

    await importFile(
      root,
      "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<v Ops>Cut.\n",
    );
    fireEvent.click(
      within(
        await within(root).findByRole("group", { name: "Import captions" }),
      ).getByRole("button", { name: "Import" }),
    );

    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0].cutsceneScript?.map((l) => l.text)).toEqual(["Cut."]);
    expect(saves[0].script?.map((l) => l.text)).toEqual(["voice"]);
  });
});

describe("the mission's briefing settings", () => {
  it("saves a layout, and takes the field off for Same as the campaign", async () => {
    const { saves } = openDrawer(mission());
    const layout = screen.getByLabelText("Briefing layout");

    expect((layout as HTMLSelectElement).value).toBe("campaign");
    fireEvent.change(layout, { target: { value: "tactical" } });
    await waitFor(() => expect(saves.at(-1)?.briefingLayout).toBe("tactical"));

    fireEvent.change(layout, { target: { value: "campaign" } });
    await waitFor(() => expect(saves).toHaveLength(2));
    expect(saves[1]).not.toHaveProperty("briefingLayout", expect.anything());
  });

  it("saves its own facts in the campaign's order, and an empty list when none is ticked", async () => {
    const { saves } = openDrawer(mission());

    fireEvent.change(screen.getByLabelText("Briefing facts"), {
      target: { value: "own" },
    });
    await waitFor(() => expect(saves.at(-1)?.briefingFacts).toEqual([]));

    fireEvent.click(screen.getByRole("checkbox", { name: "The map" }));
    await waitFor(() => expect(saves.at(-1)?.briefingFacts).toEqual(["map"]));
    fireEvent.click(screen.getByRole("checkbox", { name: "Your side" }));
    await waitFor(() =>
      expect(saves.at(-1)?.briefingFacts).toEqual(["side", "map"]),
    );

    fireEvent.click(screen.getByRole("checkbox", { name: "The map" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Your side" }));
    await waitFor(() => expect(saves.at(-1)?.briefingFacts).toEqual([]));
  });

  it("starts its own facts from the campaign's, and leaves them to the campaign again", async () => {
    const { saves } = openDrawer(mission(), {
      campaign: campaignOf({ briefingFacts: ["side", "opponents"] }),
    });

    fireEvent.change(screen.getByLabelText("Briefing facts"), {
      target: { value: "own" },
    });
    await waitFor(() =>
      expect(saves.at(-1)?.briefingFacts).toEqual(["side", "opponents"]),
    );

    fireEvent.change(screen.getByLabelText("Briefing facts"), {
      target: { value: "campaign" },
    });
    await waitFor(() => expect(saves).toHaveLength(2));
    expect(saves[1]).not.toHaveProperty("briefingFacts", expect.anything());
  });

  it("saves the debrief on blur, and removes it when emptied", async () => {
    const { saves } = openDrawer(mission());
    const debrief = screen.getByLabelText("Debrief");

    fireEvent.change(debrief, { target: { value: "Well **done**." } });
    expect(saves).toHaveLength(0);
    fireEvent.blur(debrief);
    await waitFor(() => expect(saves.at(-1)?.debrief).toBe("Well **done**."));

    fireEvent.change(debrief, { target: { value: "" } });
    fireEvent.blur(debrief);
    await waitFor(() => expect(saves).toHaveLength(2));
    expect(saves[1]).not.toHaveProperty("debrief", expect.anything());
  });
});

describe("the two warnings", () => {
  const untimed = /script has lines without a start time/;
  const fallback = /uses the Transmission layout but its script has no line/;

  it("warns that no captions will show for a voiceover whose script is not timed", () => {
    openDrawer(
      mission({
        voiceover: { kind: "file", file: "vo.ogg" },
        script: [
          line({ id: "a", text: "one", start: 5 }),
          line({ id: "b", text: "two" }),
        ],
      }),
    );

    expect(screen.getByText("No captions")).toBeTruthy();
    expect(screen.getByText(untimed)).toBeTruthy();
    expect(screen.queryByText("Shown as Dossier")).toBeNull();
  });

  it("does not warn once every line with text is timed in order", () => {
    openDrawer(
      mission({
        voiceover: { kind: "file", file: "vo.ogg" },
        script: [
          line({ id: "a", text: "one", start: 5 }),
          line({ id: "b", text: "two", start: 9 }),
          line({ id: "c", text: "   " }),
        ],
      }),
    );

    expect(screen.queryByText("No captions")).toBeNull();
  });

  it("does not warn about captions without a voiceover or without a line with text", () => {
    openDrawer(
      mission({
        script: [line({ id: "a", text: "one" })],
        cutsceneScript: [line({ id: "b", text: "two" })],
      }),
    );
    expect(screen.queryByText("No captions")).toBeNull();
    cleanup();

    openDrawer(
      mission({
        voiceover: { kind: "file", file: "vo.ogg" },
        script: [line({ id: "a", text: "  " })],
      }),
    );
    expect(screen.queryByText("No captions")).toBeNull();
  });

  it("warns that a Transmission mission with no line with text is drawn as a Dossier", () => {
    openDrawer(mission({ briefingLayout: "transmission" }));

    expect(screen.getByText("Shown as Dossier")).toBeTruthy();
    expect(screen.getByText(fallback)).toBeTruthy();
  });

  it("warns about a campaign's Transmission layout the mission inherits", () => {
    openDrawer(mission(), {
      campaign: campaignOf({ briefingLayout: "transmission" }),
    });

    expect(screen.getByText("Shown as Dossier")).toBeTruthy();
  });

  it("does not warn about the layout when the script has a line with text", () => {
    openDrawer(
      mission({
        briefingLayout: "transmission",
        script: [line({ id: "a", text: "one" })],
      }),
    );

    expect(screen.queryByText("Shown as Dossier")).toBeNull();
  });

  it("does not warn about the layout when it is not Transmission", () => {
    openDrawer(mission({ briefingLayout: "tactical" }));

    expect(screen.queryByText("Shown as Dossier")).toBeNull();
  });
});

describe("the Presentation summary", () => {
  it("says a script is there while the group is shut", () => {
    openDrawer(mission({ script: [line({ id: "a", text: "one" })] }));
    const trigger = screen.getByRole("button", { name: /^Presentation/ });
    expect(trigger.textContent).toBe("PresentationScript");
  });
});
