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
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FeaturePickerButton } from "@/scenario/pages/components/FeaturePicker";
import type { CustomFeature } from "./bindings";
import { CustomFeatureDrawer } from "./pages/components/CustomFeatureDrawer";
import { useCompileFeatures } from "./useCompileFeatures";

const m = vi.hoisted(() => ({
  custom: [] as unknown[],
  hasAlpha: true,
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
    useEffect(() => {}, []);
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
