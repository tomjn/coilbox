// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Field } from "./Field";
import { HelpPopover } from "./HelpPopover";
import { OptionSelect } from "./OptionSelect";

afterEach(cleanup);

const help = <HelpPopover label="Help: Speed">Elmos a second.</HelpPopover>;

function show(children: ReactNode) {
  render(
    <Field label="Speed" unit="elmos" hint="On land" help={help}>
      {children}
    </Field>,
  );
}
/** What a click on the label goes to. */
const labelled = () => screen.getByText("Speed").closest("label")?.control;

describe("Field with Help", () => {
  it.each(["Speed", "elmos", "On land"])(
    "gives a click on %s to the field, and leaves Help shut",
    (words) => {
      const clicked = vi.fn();
      show(<input onClick={clicked} />);
      fireEvent.click(screen.getByText(words));
      expect(clicked).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(labelled()).toBe(screen.getByRole("textbox"));
    },
  );

  it("names the field, and not after its Help", () => {
    show(<input />);
    expect(screen.getByRole("textbox", { name: /^Speed/ })).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: /Help/ })).toBeNull();
  });

  it("belongs to a list, and to the first of several controls", () => {
    show(
      <OptionSelect
        value="a"
        onValueChange={() => {}}
        options={[{ value: "a", label: "A" }]}
      />,
    );
    expect(labelled()).toBe(screen.getByRole("combobox"));
    cleanup();
    show(
      <div>
        <input aria-label="First" />
        <button type="button">Browse</button>
      </div>,
    );
    expect(labelled()).toBe(screen.getByLabelText("First"));
  });

  it("opens Help from its own button", () => {
    show(<input />);
    fireEvent.click(screen.getByRole("button", { name: "Help: Speed" }));
    expect(screen.getByRole("dialog").textContent).toBe("Elmos a second.");
  });
});
