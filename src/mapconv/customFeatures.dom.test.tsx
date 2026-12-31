// @vitest-environment happy-dom
/**
 * A map's own features (issue #6088): the "Add your own" form's checks, and a
 * saved feature appearing in the picker under "This map".
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

import { afterEach, describe, expect, it, vi } from "vitest";
import { FeaturePickerButton } from "@/scenario/pages/components/FeaturePicker";
import type { CustomFeature } from "./bindings";
import { CustomFeatureDrawer } from "./pages/components/CustomFeatureDrawer";
import { useCompileFeatures } from "./useCompileFeatures";

const m = vi.hoisted(() => ({
  custom: [] as unknown[],
  hasAlpha: true,
  model: {} as Record<string, unknown>,
  save: vi.fn(async () => "my_rock"),
}));

vi.mock("@picoframe/frame", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
  useSetting: (_key: string, fallback: unknown) => [fallback, () => {}],
}));
vi.mock("./bindings", () => ({
  mcReadFeatures: async () => ({ features: [], errors: [] }),
  mcReadCustomFeatures: async () => ({
    features: m.custom,
    models: {},
    points: null,
    errors: [],
  }),
  mcInspectFeatureModel: async () => ({
    height: 36.4,
    texture1: "rock.tga",
    texture2: "",
    found1: "/src/rock.tga",
    found2: null,
    ...m.model,
  }),
  mcTextureHasAlpha: async () => m.hasAlpha,
  mcSaveCustomFeature: m.save,
}));
vi.mock("@/play/config", () => ({
  usePreferredTarget: () => ({ target: undefined }),
}));
vi.mock("@/content/config", () => ({
  useUnitsyncScan: () => ({ data: undefined, loading: false }),
}));
vi.mock("@/lib/mapFeatures/useGameFeatures", () => ({
  useGameFeatures: () => ({ features: [], loading: false }),
}));
vi.mock("./pages/components/PathField", () => ({
  PathField: ({
    label,
    value,
    onChange,
  }: {
    label: string;
    value: string;
    onChange: (path: string) => void;
  }) => {
    return (
      <input
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  },
}));

const feature = (name: string): CustomFeature => ({
  name,
  description: "",
  object: `${name}.s3o`,
  footprintX: 2,
  footprintZ: 2,
  height: 36,
  blocking: true,
  reclaimable: true,
  metal: 10,
  energy: 0,
  damage: 100,
  owned: true,
  file: `features/${name}.lua`,
});

afterEach(() => {
  cleanup();
  m.custom = [];
  m.hasAlpha = true;
  m.model = {};
  m.save.mockClear();
});

function form() {
  const onSaved = vi.fn();
  render(
    <CustomFeatureDrawer
      folder="/proj"
      features={[feature("old_rock")]}
      gameNames={["TreeType0"]}
      onClose={() => {}}
      onSaved={onSaved}
    />,
  );
  const add = () =>
    screen.getByRole("button", { name: "Add feature" }) as HTMLButtonElement;
  const name = (value: string) =>
    fireEvent.change(screen.getByRole("textbox", { name: /^Name/ }), {
      target: { value },
    });
  const pick = () =>
    fireEvent.change(screen.getByRole("textbox", { name: "Model" }), {
      target: { value: "/src/My Rock.s3o" },
    });
  return { onSaved, add, name, pick };
}

describe("Add your own", () => {
  it("fills the form from the model and saves it", async () => {
    const { onSaved, add, pick } = form();
    expect(add().disabled).toBe(true);
    pick();
    await waitFor(() => expect(add().disabled).toBe(false));
    fireEvent.click(add());
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("my_rock"));
    expect(m.save).toHaveBeenCalledWith(
      expect.objectContaining({
        folder: "/proj",
        gameNames: ["TreeType0"],
        feature: expect.objectContaining({
          name: "My_Rock",
          height: 36,
          model: "/src/My Rock.s3o",
          texture1: "/src/rock.tga",
          clearAlpha: false,
        }),
      }),
    );
  });

  it("refuses a bad, long or taken name and warns of a wreck mark", async () => {
    const { add, name, pick } = form();
    pick();
    await waitFor(() => expect(add().disabled).toBe(false));
    for (const bad of ["two words", "a".repeat(32), "OLD_ROCK", "treetype0"]) {
      name(bad);
      expect(screen.getByRole("alert").textContent).toBeTruthy();
      expect(add().disabled).toBe(true);
    }
    name("rock_dead");
    expect(screen.getByRole("status").textContent).toContain("_dead");
    expect(add().disabled).toBe(false);
  });

  it("offers a copy with alpha 0 for a texture with no alpha", async () => {
    m.hasAlpha = false;
    const { add, pick } = form();
    pick();
    await screen.findByRole("checkbox", { name: /alpha 0/ });
    fireEvent.click(add());
    await waitFor(() =>
      expect(m.save).toHaveBeenCalledWith(
        expect.objectContaining({
          feature: expect.objectContaining({ clearAlpha: true }),
        }),
      ),
    );
  });
});

describe("glow, metal and the normal map", () => {
  const two = { texture2: "coilbox_a-tex2.png", found2: "/src/tex2.png" };
  const NORMAL = "unittextures/coilbox_indoor-normal.png";
  const field = () => screen.getByRole("textbox", { name: "Normal map" });
  const glow = () => screen.getByRole("switch", { name: /^Glow and metal/ });
  const sent = async (press: string) => {
    const button = () => screen.getByRole("button", { name: press });
    await waitFor(() =>
      expect((button() as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(button());
    await waitFor(() => expect(m.save).toHaveBeenCalled());
    const [call] = m.save.mock.calls[0] as unknown as [
      { feature: Record<string, unknown> },
    ];
    return call.feature;
  };
  async function edit(light: CustomFeature["light"]) {
    m.model = two;
    render(
      <CustomFeatureDrawer
        folder="/proj"
        edited={{ ...feature("bay"), light }}
        features={[]}
        gameNames={[]}
        onClose={() => {}}
        onSaved={() => {}}
      />,
    );
    await screen.findByRole("textbox", { name: /^Texture coilbox_a/ });
  }

  it("come with a model that the unit builder exported", async () => {
    m.model = { ...two, normal: "/src/normal.png", pbr: true };
    form().pick();
    await screen.findByDisplayValue("/src/normal.png");
    expect(glow().getAttribute("aria-checked")).toBe("true");
    expect(await sent("Add feature")).toMatchObject({
      normal: "/src/normal.png",
      pbr: true,
    });
  });

  it("are off for another model until the author says so", async () => {
    m.model = two;
    form().pick();
    await waitFor(() =>
      expect(glow().getAttribute("aria-checked")).toBe("false"),
    );
    fireEvent.click(glow());
    fireEvent.change(field(), { target: { value: "/src/mine.dds" } });
    expect(await sent("Add feature")).toMatchObject({
      normal: "/src/mine.dds",
      pbr: true,
    });
  });

  it("stay as they are when an edit does not touch them", async () => {
    await edit({ normal: NORMAL, pbr: true, byGame: false });
    expect((field() as HTMLInputElement).value).toBe(`/proj/${NORMAL}`);
    expect(glow().getAttribute("aria-checked")).toBe("true");
    const { normal, pbr } = await sent("Save feature");
    expect([normal, pbr]).toEqual([undefined, undefined]);
  });

  it("go when an edit takes them out", async () => {
    await edit({ normal: NORMAL, pbr: true, byGame: false });
    fireEvent.click(glow());
    fireEvent.change(field(), { target: { value: "" } });
    expect(await sent("Save feature")).toMatchObject({
      normal: "",
      pbr: false,
    });
  });

  it("are not offered for a model that each game has its own of", async () => {
    await edit({ normal: null, pbr: true, byGame: true });
    expect(screen.queryByRole("switch", { name: /^Glow/ })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Normal map" })).toBeNull();
    expect((await sent("Save feature")).pbr).toBeUndefined();
  });
});

function Picker({ filesVersion }: { filesVersion: number }) {
  const { types } = useCompileFeatures({
    folder: "/proj",
    featuresFile: "",
    docFeatures: [],
    refresh: 0,
    on: false,
    picking: true,
    filesVersion,
  });
  return (
    <FeaturePickerButton
      features={types}
      units={new Set()}
      value=""
      onValueChange={() => {}}
      onClear={() => {}}
      loading={false}
      source={null}
    />
  );
}

describe("the picker", () => {
  it("lists a newly written feature under This map", async () => {
    const view = render(<Picker filesVersion={0} />);
    const open = () => screen.getByRole("button", { name: /Pick a feature/ });
    fireEvent.click(open());
    expect(screen.queryByText("This map")).toBeNull();
    m.custom = [feature("my_rock")];
    view.rerender(<Picker filesVersion={1} />);
    await screen.findByText("This map");
    expect(screen.getByRole("button", { name: /my_rock/ })).toBeTruthy();
  });
});
