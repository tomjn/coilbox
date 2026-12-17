// @vitest-environment happy-dom
/**
 * The Compile page's Other settings section (issue #6091).
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { MapinfoSetting } from "../../bindings";
import { type OtherEdit, toSettingEdits } from "../../mapinfoSettings";
import { OtherSettings } from "./OtherSettings";

const FILE: MapinfoSetting[] = [
  { path: ["grass", "bladeWaveScale"], value: 2, shown: "2" },
  { path: ["grass", "bladeWidth"], value: null, shown: "1.5" },
  { path: ["atmosphere", "skyDir"], value: [0, 0, 1], shown: "[0,0,1]" },
  { path: ["custom", "FogBank"], value: "low", shown: "low" },
];

let edits: OtherEdit[] = [];

function Section() {
  const [value, setValue] = useState<OtherEdit[]>([]);
  edits = value;
  return <OtherSettings file={FILE} edits={value} onChange={setValue} />;
}

const input = (name: string) =>
  screen.getByLabelText(name, { selector: "input" }) as HTMLInputElement;
const type = (name: string, value: string) =>
  fireEvent.change(input(name), { target: { value } });
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

afterEach(cleanup);

describe("Other settings", () => {
  it("lists what the file sets, with the engine's warning", () => {
    render(<Section />);
    expect(input("grass.bladeWaveScale").value).toBe("2");
    expect(input("custom.FogBank").value).toBe("low");
    expect(screen.getByText(/never used and now deprecated/)).toBeTruthy();
  });

  it("shows a computed value read only, with no Remove", () => {
    render(<Section />);
    expect(input("grass.bladeWidth").readOnly).toBe(true);
    expect(input("grass.bladeWidth").value).toBe("1.5");
    expect(
      screen.queryByRole("button", { name: "Remove grass.bladeWidth" }),
    ).toBeNull();
  });

  it("holds only what differs from the file, and removals", () => {
    render(<Section />);
    type("grass.bladeWaveScale", "3");
    expect(toSettingEdits(edits)).toEqual([
      { path: ["grass", "bladeWaveScale"], value: 3 },
    ]);
    type("grass.bladeWaveScale", "2");
    expect(edits).toEqual([]);
    click("Remove custom.FogBank");
    expect(screen.queryByLabelText("custom.FogBank")).toBeNull();
    expect(toSettingEdits(edits)).toEqual([
      { path: ["custom", "FogBank"], value: null },
    ]);
  });

  it("offers the keys that are not set, and adds one at its default", () => {
    render(<Section />);
    click("Add setting");
    const list = within(screen.getByRole("listbox"));
    expect(list.queryByText("grass.bladeWaveScale")).toBeNull();
    expect(list.queryByText("atmosphere.fogColor")).toBeNull();
    fireEvent.click(list.getByText("grass.bladeColor"));
    expect(toSettingEdits(edits)).toEqual([
      { path: ["grass", "bladeColor"], value: [0.1, 0.4, 0.1] },
    ]);
    expect(input("grass.bladeColor").type).toBe("color");
  });

  it("adds a custom name of the chosen type once", () => {
    render(<Section />);
    type("New custom name", "fogbank");
    expect(
      (screen.getByRole("button", { name: "Add" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    type("New custom name", "Wind");
    click("Add");
    type("custom.Wind", "gusty");
    expect(toSettingEdits(edits)).toEqual([
      { path: ["custom", "Wind"], value: "gusty" },
    ]);
  });
});
