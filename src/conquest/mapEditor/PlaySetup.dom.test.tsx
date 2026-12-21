// @vitest-environment happy-dom
/**
 * The editor's play setup (issue #5978): the faction list and its drawer form,
 * the player's default faction, the Warpath start and goal, and the owner,
 * capital, difficulty and Warpath kind of a selected location. Each change goes
 * through the real parser, as the page's change function does.
 */
import { DrawerHost, DrawerProvider } from "@picoframe/frame";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useMemo, useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HandmadeMapError } from "../handmade/errors";
import {
  manifestToJson,
  parseManifest,
  type ResolvedManifest,
} from "../handmade/manifest";
import { LocationPanel } from "./LocationPanel";
import { PlaySetup } from "./PlaySetup";
import { fiveStars } from "./playFixtures.testhelper";
import { addFaction, placesOf, setOwner, setWarpath } from "./playRules";
import type { MapEdit, MapEditing } from "./useMapEditing";

const h = vi.hoisted(() => ({
  installed: true,
  ais: [] as { kind: string; shortName: string; name?: string }[],
  sides: [] as { name: string }[],
}));

vi.mock("../../play/config", () => ({
  usePreferredTarget: () => ({
    target: { enginePath: "/engine", dataDir: "/data" },
  }),
  useSkirmishAis: () => ({ ais: h.ais }),
}));
vi.mock("../../content/config", () => ({
  useUnitsyncScan: () => ({
    data: {
      games: h.installed
        ? [
            {
              name: "Test Game 1.0",
              info: { shortname: "TG", version: "1.0" },
              primaryArchive: { name: "tg.sdz" },
            },
          ]
        : [],
    },
  }),
  useUnitsyncGameInfo: () => ({ info: { sides: h.sides } }),
}));

/** What the harness last saved, and what the parser said about it. */
const saved = {
  manifest: undefined as ResolvedManifest | undefined,
  errors: [] as HandmadeMapError[],
};

/** The manifest last saved. Throws before the first change. */
const now = () => {
  if (!saved.manifest) throw new Error("nothing has been saved");
  return saved.manifest;
};
const placeNow = (id: string) => placesOf(now()).find((p) => p.id === id);

/** A stand-in for `useMapEditing` that checks each change with the parser. */
function Harness({
  initial,
  selected,
}: {
  initial: ResolvedManifest;
  selected?: string;
}) {
  const [manifest, setManifest] = useState(initial);
  const latest = useRef(initial);
  const [open, setOpen] = useState(false);
  const editing = useMemo(
    () =>
      ({
        manifest,
        change: (edit: MapEdit) => {
          const next = typeof edit === "function" ? edit(latest.current) : edit;
          const checked = parseManifest(manifestToJson(next));
          saved.errors = checked.errors;
          if (!checked.manifest) return false;
          latest.current = checked.manifest;
          saved.manifest = checked.manifest;
          setManifest(checked.manifest);
          return true;
        },
        type: vi.fn(),
        commitTyping: vi.fn(),
      }) as unknown as MapEditing,
    [manifest],
  );
  return selected ? (
    <LocationPanel
      manifest={manifest}
      id={selected}
      point={[0, 0]}
      editing={editing}
      onDelete={vi.fn()}
    />
  ) : (
    <PlaySetup
      manifest={manifest}
      editing={editing}
      open={open}
      onOpenChange={setOpen}
    />
  );
}

function renderSetup(initial: ResolvedManifest, selected?: string) {
  return render(
    <DrawerProvider>
      <Harness initial={initial} selected={selected} />
      <DrawerHost />
    </DrawerProvider>,
  );
}

const RIVAL = {
  name: "Rival Crew",
  color: "#ff3524",
  capital: "loc-5",
  playable: true,
};

/** Star 1 is the player's capital, and Rival Crew holds Star 4 and its capital
 * Star 5. */
function twoFactions(): ResolvedManifest {
  const added = addFaction(fiveStars(), RIVAL);
  return setOwner(added.manifest, "loc-4", added.id);
}

const openSetup = () =>
  fireEvent.click(screen.getByRole("button", { name: "Play setup" }));

/** The text a select shows. */
const shown = (name: string) =>
  screen.getByRole("combobox", { name }).textContent;

function choose(select: string, option: string) {
  fireEvent.click(screen.getByRole("combobox", { name: select }));
  fireEvent.click(screen.getByRole("option", { name: option }));
}

const isDisabled = (el: HTMLElement) => (el as HTMLButtonElement).disabled;

beforeEach(() => {
  h.installed = true;
  h.ais = [];
  h.sides = [];
  saved.manifest = undefined;
  saved.errors = [];
});
afterEach(cleanup);

describe("the Play setup section", () => {
  it("is closed until it is opened", () => {
    renderSetup(fiveStars());
    expect(screen.queryByRole("list", { name: "Factions" })).toBeNull();
    openSetup();
    const list = screen.getByRole("list", { name: "Factions" });
    expect(within(list).getByText("Player")).toBeTruthy();
  });

  it("adds a faction once it has a name and a capital", async () => {
    renderSetup(fiveStars());
    openSetup();
    fireEvent.click(screen.getByRole("button", { name: "Add faction" }));
    const save = await screen.findByRole("button", { name: "Save" });
    expect(isDisabled(save)).toBe(true);

    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
      target: { value: "Rival Crew" },
    });
    expect(isDisabled(save)).toBe(true);

    // The player's capital is not on offer.
    fireEvent.click(screen.getByRole("combobox", { name: "Capital" }));
    expect(screen.queryByRole("option", { name: "Star 1" })).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: "Star 5" }));
    expect(isDisabled(save)).toBe(false);
    fireEvent.click(save);

    await waitFor(() => expect(saved.manifest?.factions).toHaveLength(2));
    expect(saved.errors).toEqual([]);
    expect(now().factions[1]).toMatchObject({
      id: "rival-crew",
      name: "Rival Crew",
    });
    expect(placeNow("loc-5")).toMatchObject({
      owner: "rival-crew",
      capital: true,
    });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Save" })).toBeNull(),
    );
    expect(
      within(screen.getByRole("list", { name: "Factions" })).getByText(
        "Rival Crew",
      ),
    ).toBeTruthy();
  });

  it("starts a new faction on the first colour no faction uses", async () => {
    renderSetup(fiveStars());
    openSetup();
    fireEvent.click(screen.getByRole("button", { name: "Add faction" }));
    const colour = (await screen.findByLabelText("Colour")) as HTMLInputElement;
    expect(colour.value).toBe("#ff3524");
  });

  it("edits a faction and moves its capital", async () => {
    renderSetup(twoFactions());
    openSetup();
    fireEvent.click(screen.getByRole("button", { name: "Edit Rival Crew" }));
    await screen.findByRole("button", { name: "Save" });
    expect(shown("Capital")).toBe("Star 5");
    choose("Capital", "Star 4");
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
      target: { value: "Renamed" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(saved.manifest).toBeDefined());
    expect(saved.errors).toEqual([]);
    expect(now().factions[1]).toMatchObject({
      id: "rival-crew",
      name: "Renamed",
    });
    expect(placeNow("loc-4")?.capital).toBe(true);
    expect(placeNow("loc-5")?.capital).toBeUndefined();
    expect(placeNow("loc-5")?.owner).toBe("rival-crew");
  });

  it("does not offer another faction's capital", async () => {
    renderSetup(twoFactions());
    openSetup();
    fireEvent.click(screen.getByRole("button", { name: "Edit Rival Crew" }));
    await screen.findByRole("button", { name: "Save" });
    fireEvent.click(screen.getByRole("combobox", { name: "Capital" }));
    expect(screen.queryByRole("option", { name: "Star 1" })).toBeNull();
    expect(screen.getByRole("option", { name: "Star 5" })).toBeTruthy();
  });

  it("refuses an aggression outside 0 to 1", async () => {
    renderSetup(twoFactions());
    openSetup();
    fireEvent.click(screen.getByRole("button", { name: "Edit Rival Crew" }));
    const save = await screen.findByRole("button", { name: "Save" });
    const aggression = screen.getByRole("spinbutton", { name: "Aggression" });
    fireEvent.change(aggression, { target: { value: "2" } });
    expect(isDisabled(save)).toBe(true);
    fireEvent.change(aggression, { target: { value: "0.5" } });
    expect(isDisabled(save)).toBe(false);
    fireEvent.change(aggression, { target: { value: "" } });
    expect(isDisabled(save)).toBe(false);
  });
});

describe("the AI and Side selects", () => {
  it("list the game's AIs and sides, and leave the keys out by default", async () => {
    h.ais = [
      { kind: "lua", shortName: "Brutal", name: "Brutal bot" },
      { kind: "native", shortName: "Null" },
    ];
    h.sides = [{ name: "Core" }, { name: "Arm" }];
    renderSetup(twoFactions());
    openSetup();
    fireEvent.click(screen.getByRole("button", { name: "Edit Rival Crew" }));
    await screen.findByRole("button", { name: "Save" });
    expect(shown("AI")).toBe("Chosen by difficulty");
    expect(shown("Side")).toBe("Engine default");

    choose("AI", "Brutal bot");
    choose("Side", "Core");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saved.manifest).toBeDefined());
    expect(now().factions[1]).toMatchObject({
      aiKey: "lua:Brutal",
      side: "Core",
    });

    fireEvent.click(screen.getByRole("button", { name: "Edit Rival Crew" }));
    await screen.findByRole("button", { name: "Save" });
    expect(shown("AI")).toBe("Brutal bot");
    choose("AI", "Chosen by difficulty");
    choose("Side", "Engine default");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(now().factions[1].aiKey).toBeUndefined());
    expect(now().factions[1].side).toBeUndefined();
  });

  it("are disabled and show the held value when the game is not installed", async () => {
    h.installed = false;
    const base = twoFactions();
    renderSetup({
      ...base,
      factions: base.factions.map((f) =>
        f.id === "rival-crew" ? { ...f, aiKey: "lua:Gone", side: "Core" } : f,
      ),
    });
    openSetup();
    fireEvent.click(screen.getByRole("button", { name: "Edit Rival Crew" }));
    await screen.findByRole("button", { name: "Save" });
    const ai = screen.getByRole("combobox", { name: "AI" });
    const side = screen.getByRole("combobox", { name: "Side" });
    expect(isDisabled(ai)).toBe(true);
    expect(isDisabled(side)).toBe(true);
    expect(ai.textContent).toBe("lua:Gone");
    expect(side.textContent).toBe("Core");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saved.manifest).toBeDefined());
    expect(now().factions[1]).toMatchObject({
      aiKey: "lua:Gone",
      side: "Core",
    });
  });
});

describe("the guards on the last faction", () => {
  it("cannot remove or untick the only faction", async () => {
    renderSetup(fiveStars());
    openSetup();
    expect(
      isDisabled(screen.getByRole("button", { name: "Remove Player" })),
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Edit Player" }));
    await screen.findByRole("button", { name: "Save" });
    expect(
      isDisabled(
        screen.getByRole("checkbox", {
          name: "The player can pick this faction",
        }),
      ),
    ).toBe(true);
  });

  it("cannot remove or untick the last faction the player can pick", async () => {
    const base = twoFactions();
    renderSetup({
      ...base,
      factions: base.factions.map((f) =>
        f.id === "rival-crew" ? { ...f, playable: false } : f,
      ),
    });
    openSetup();
    expect(
      isDisabled(screen.getByRole("button", { name: "Remove Player" })),
    ).toBe(true);
    expect(
      isDisabled(screen.getByRole("button", { name: "Remove Rival Crew" })),
    ).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Edit Player" }));
    await screen.findByRole("button", { name: "Save" });
    const pick = screen.getByRole("checkbox", {
      name: "The player can pick this faction",
    });
    expect(isDisabled(pick)).toBe(true);
    cleanup();

    // With another faction the player can pick, it can be unticked.
    renderSetup(twoFactions());
    openSetup();
    fireEvent.click(screen.getByRole("button", { name: "Edit Player" }));
    await screen.findByRole("button", { name: "Save" });
    expect(
      isDisabled(
        screen.getByRole("checkbox", {
          name: "The player can pick this faction",
        }),
      ),
    ).toBe(false);
  });

  it("asks before removing, then leaves its locations neutral", async () => {
    renderSetup(twoFactions());
    openSetup();
    fireEvent.click(screen.getByRole("button", { name: "Remove Rival Crew" }));
    expect(saved.manifest).toBeUndefined();
    fireEvent.click(
      await screen.findByRole("button", { name: "Remove faction" }),
    );
    await waitFor(() => expect(saved.manifest).toBeDefined());
    expect(saved.errors).toEqual([]);
    expect(now().factions.map((f) => f.id)).toEqual(["player"]);
    for (const id of ["loc-4", "loc-5"]) {
      expect(placeNow(id)?.owner ?? "neutral").toBe("neutral");
      expect(placeNow(id)?.capital).toBeUndefined();
    }
  });
});

describe("the default faction", () => {
  it("lists the factions the player can pick, and First in the list", () => {
    const base = twoFactions();
    renderSetup({
      ...base,
      factions: [
        ...base.factions,
        {
          id: "extras",
          name: "Extras",
          color: "#00c853",
          playable: false,
        },
      ],
    });
    openSetup();
    expect(shown("Default faction")).toBe("First in the list");
    fireEvent.click(screen.getByRole("combobox", { name: "Default faction" }));
    expect(screen.getByRole("option", { name: "Rival Crew" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Extras" })).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: "Rival Crew" }));
    expect(now().playerFaction).toBe("rival-crew");
    choose("Default faction", "First in the list");
    expect(now().playerFaction).toBeUndefined();
  });
});

describe("the Warpath start and goal", () => {
  it("saves warpath only with both ends, and holds one end until then", () => {
    renderSetup(fiveStars());
    openSetup();
    choose("Warpath start", "Star 1");
    expect(shown("Warpath start")).toBe("Star 1");
    expect(saved.manifest).toBeUndefined();

    // The start is not offered as the goal.
    fireEvent.click(screen.getByRole("combobox", { name: "Warpath goal" }));
    expect(screen.queryByRole("option", { name: "Star 1" })).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: "Star 5" }));
    expect(now().warpath).toEqual({ start: "loc-1", goal: "loc-5" });
    expect(saved.errors).toEqual([]);

    // Clearing an end removes warpath and keeps the other end on screen.
    choose("Warpath start", "None");
    expect(now().warpath).toBeUndefined();
    expect(saved.errors).toEqual([]);
    expect(shown("Warpath start")).toBe("None");
    expect(shown("Warpath goal")).toBe("Star 5");
  });

  it("shows the ends a map already has", () => {
    renderSetup(setWarpath(fiveStars(), "loc-2", "loc-4"));
    openSetup();
    expect(shown("Warpath start")).toBe("Star 2");
    expect(shown("Warpath goal")).toBe("Star 4");
  });

  it("clears the kind of a location chosen as an end", () => {
    const kinded = {
      ...fiveStars(),
      locations: fiveStars().locations.map((l) =>
        l.id === "loc-2" ? { ...l, warpath: { kind: "shop" as const } } : l,
      ),
    };
    renderSetup(kinded);
    openSetup();
    choose("Warpath start", "Star 2");
    choose("Warpath goal", "Star 5");
    expect(placeNow("loc-2")?.warpath).toBeUndefined();
    expect(saved.errors).toEqual([]);
  });
});

describe("a location's play fields", () => {
  it("sets the owner, and the capital moves with a tick", () => {
    renderSetup(twoFactions(), "loc-4");
    expect(shown("Owner")).toBe("Rival Crew");
    choose("Owner", "Player");
    expect(placeNow("loc-4")?.owner).toBe("player");
    choose("Owner", "Neutral");
    expect(placeNow("loc-4")?.owner ?? "neutral").toBe("neutral");
    expect(saved.errors).toEqual([]);
  });

  it("moves a faction's capital to the location when Capital is ticked", () => {
    renderSetup(twoFactions(), "loc-4");
    fireEvent.click(screen.getByRole("checkbox", { name: "Capital" }));
    expect(placeNow("loc-4")?.capital).toBe(true);
    expect(placeNow("loc-5")?.capital).toBeUndefined();
    expect(placeNow("loc-5")?.owner).toBe("rival-crew");
    expect(saved.errors).toEqual([]);
  });

  it("locks the owner and the capital box on a capital", () => {
    renderSetup(twoFactions(), "loc-5");
    const capital = screen.getByRole("checkbox", { name: "Capital" });
    expect(capital.getAttribute("aria-checked")).toBe("true");
    expect(isDisabled(capital)).toBe(true);
    expect(isDisabled(screen.getByRole("combobox", { name: "Owner" }))).toBe(
      true,
    );
  });

  it("disables Capital on a neutral location", () => {
    renderSetup(twoFactions(), "loc-2");
    expect(shown("Owner")).toBe("Neutral");
    expect(isDisabled(screen.getByRole("checkbox", { name: "Capital" }))).toBe(
      true,
    );
  });

  it("sets the difficulty from 1 to 5", () => {
    renderSetup(fiveStars(), "loc-2");
    expect(shown("Difficulty")).toBe("1");
    fireEvent.click(screen.getByRole("combobox", { name: "Difficulty" }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
    ]);
    fireEvent.click(screen.getByRole("option", { name: "4" }));
    expect(placeNow("loc-2")?.difficulty).toBe(4);
  });

  it("sets the Warpath kind, and Chosen by the run leaves it out", () => {
    renderSetup(fiveStars(), "loc-2");
    expect(shown("Warpath kind")).toBe("Chosen by the run");
    choose("Warpath kind", "Elite");
    expect(placeNow("loc-2")?.warpath).toEqual({ kind: "elite" });
    choose("Warpath kind", "Chosen by the run");
    expect(placeNow("loc-2")?.warpath).toBeUndefined();
    expect(saved.errors).toEqual([]);
  });

  it("offers each Warpath kind", () => {
    renderSetup(fiveStars(), "loc-2");
    fireEvent.click(screen.getByRole("combobox", { name: "Warpath kind" }));
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Chosen by the run",
      "Battle",
      "Elite",
      "Shop",
      "Event",
      "Reward",
    ]);
  });

  it("disables the Warpath kind on the start and the goal", () => {
    renderSetup(setWarpath(fiveStars(), "loc-2", "loc-4"), "loc-2");
    expect(
      isDisabled(screen.getByRole("combobox", { name: "Warpath kind" })),
    ).toBe(true);
    cleanup();
    renderSetup(setWarpath(fiveStars(), "loc-2", "loc-4"), "loc-4");
    expect(
      isDisabled(screen.getByRole("combobox", { name: "Warpath kind" })),
    ).toBe(true);
    cleanup();
    renderSetup(setWarpath(fiveStars(), "loc-2", "loc-4"), "loc-3");
    expect(
      isDisabled(screen.getByRole("combobox", { name: "Warpath kind" })),
    ).toBe(false);
  });

  it("keeps the battle, scenario and blurb through every change", () => {
    renderSetup(twoFactions(), "loc-2");
    choose("Owner", "Player");
    choose("Difficulty", "3");
    choose("Warpath kind", "Shop");
    fireEvent.click(screen.getByRole("checkbox", { name: "Capital" }));
    expect(placeNow("loc-2")?.battle).toEqual({ mapName: "Tumult" });
    expect(saved.errors).toEqual([]);
    cleanup();

    renderSetup(twoFactions(), "loc-3");
    choose("Owner", "Rival Crew");
    choose("Difficulty", "2");
    expect(placeNow("loc-3")).toMatchObject({
      scenario: "siege.json",
      blurb: "A siege.",
    });
  });
});
