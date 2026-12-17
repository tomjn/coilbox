// @vitest-environment happy-dom
/** The Map options section (issue #6095). */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MapOption } from "../../bindings";
import { newOption } from "../../mapOptions";
import { MapOptionsSection } from "./MapOptionsSection";

const m = vi.hoisted(() => ({ read: vi.fn() }));

vi.mock("../../bindings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../bindings")>()),
  mcReadMapOptions: m.read,
}));

const takeOver = vi.fn();
let latest: MapOption[] | undefined;

function Harness({ start }: { start?: MapOption[] }) {
  const [options, setOptions] = useState(start);
  latest = options;
  return (
    <MapOptionsSection
      outDir="/m"
      version={0}
      options={options}
      onChange={setOptions}
      onTakeOver={takeOver}
    />
  );
}

const option = (key: string, patch: Partial<MapOption> = {}): MapOption => ({
  ...newOption("number", []),
  key,
  name: key,
  ...patch,
});

const list = (): MapOption =>
  option("metal", {
    type: "list",
    def: "low",
    items: [
      { key: "low", name: "Scarce", desc: "" },
      { key: "high", name: "Plenty", desc: "" },
    ],
  });

function setup(start?: MapOption[]) {
  m.read.mockResolvedValue({ file: null });
  render(<Harness start={start} />);
}

const commit = (label: string, value: string) => {
  const field = screen.getByLabelText(label);
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("Map options", () => {
  it("adds a number option", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Add option" }));
    fireEvent.click(screen.getByRole("button", { name: "Number" }));
    commit("Key", "Tide Rate");
    commit("Default", "20");
    commit("Maximum", "100");
    expect(latest).toMatchObject([
      { type: "number", key: "tide_rate", def: "20", max: "100" },
    ]);
  });

  it("reorders from the handle", () => {
    setup([option("first"), option("second")]);
    fireEvent.keyDown(
      screen.getByRole("button", { name: "Reorder first, 1 of 2" }),
      { key: "ArrowDown" },
    );
    expect(latest?.map((o) => o.key)).toEqual(["second", "first"]);
  });

  it("shows a list option's items in the preview", () => {
    setup([list()]);
    const preview = screen.getByRole("button", {
      name: /How the lobby shows it/,
    }).parentElement?.parentElement as HTMLElement;
    // The closed list shows the default's name.
    expect(within(preview).getByRole("combobox").textContent).toContain(
      "Scarce",
    );
    fireEvent.keyDown(within(preview).getByRole("combobox"), {
      key: "ArrowDown",
    });
    expect(screen.getByRole("option", { name: "Plenty" })).toBeTruthy();
  });

  it("shows an author's file read only, with a button to take it over", async () => {
    m.read.mockResolvedValue({
      file: { own: false, options: [list()], skipped: [] },
    });
    render(<Harness />);
    const button = await screen.findByRole("button", {
      name: "Take over mapoptions.lua",
    });
    expect(
      (screen.getByLabelText("Key").closest("fieldset") as HTMLFieldSetElement)
        .disabled,
    ).toBe(true);
    fireEvent.click(button);
    expect(takeOver).toHaveBeenCalledWith([list()]);
  });
});
