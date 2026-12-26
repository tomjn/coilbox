// @vitest-environment happy-dom
/**
 * What the note over the blueprint editor's view says about buildings it
 * cannot draw (issue #7142).
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { DrawnNote } from "./BlueprintEditor";

afterEach(cleanup);

const note = (gameName: string) =>
  render(
    <DrawnNote
      gameName={gameName}
      gameMissing={false}
      missing={["fedmenlo"]}
      drawing={false}
      placed={1}
    />,
  );

it("says the blueprint names no game, and blames no units for it", () => {
  const { container } = note("");
  expect(
    screen.getByText(
      "This blueprint names no game, so its buildings are drawn as boxes.",
    ),
  ).toBeTruthy();
  expect(container.textContent).not.toContain("fedmenlo");
});

it("names the units the blueprint's game does not have", () => {
  note("Demo");
  expect(
    screen.getByText("1 unit type not in Demo, drawn as boxes: fedmenlo"),
  ).toBeTruthy();
});
