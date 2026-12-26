// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { OptionSelect } from "./OptionSelect";

afterEach(cleanup);

const shown = () => screen.getByRole("combobox").textContent;

const factions = [
  { value: "", label: "Every faction" },
  { value: "arm", label: "Arm" },
];

describe("OptionSelect with an empty value", () => {
  it("shows the option that has it", () => {
    render(
      <OptionSelect value="" onValueChange={() => {}} options={factions} />,
    );
    expect(shown()).toBe("Every faction");
  });

  it("shows the other options as before", () => {
    render(
      <OptionSelect value="arm" onValueChange={() => {}} options={factions} />,
    );
    expect(shown()).toBe("Arm");
  });

  it("shows the placeholder when no option has it", () => {
    render(
      <OptionSelect
        value=""
        onValueChange={() => {}}
        options={factions.slice(1)}
        placeholder="Pick a faction"
      />,
    );
    expect(shown()).toBe("Pick a faction");
  });
});
