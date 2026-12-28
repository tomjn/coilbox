// @vitest-environment happy-dom

/** What the Open Annihilation map list shows while it is read (issue #6836).
 *  Drawn with the real select, which is what decides that. */

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const playOaMaps = vi.hoisted(() => vi.fn());
vi.mock("../../play/bindings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../play/bindings")>()),
  playOaMaps,
}));

import { OaMapChoice } from "./OaMapChoice";

const MAPS = { maps: [{ shownName: "Shew Drop", key: "Comet Catcher" }] };
const shown = () => screen.getByRole("combobox").textContent;

afterEach(cleanup);

/** Draw the choice with the list held back. */
function show(value: string) {
  let answer = (_: typeof MAPS) => {};
  let refuse = (_: Error) => {};
  playOaMaps.mockReturnValue(
    new Promise<typeof MAPS>((resolve, reject) => {
      answer = resolve;
      refuse = reject;
    }),
  );
  const onChange = vi.fn();
  render(<OaMapChoice path="/oa" value={value} onChange={onChange} />);
  return {
    onChange,
    answer: () => act(async () => answer(MAPS)),
    refuse: () => act(async () => refuse(new Error("would not run"))),
  };
}

describe("the Open Annihilation map choice", () => {
  it("says it is reading the maps until they arrive", async () => {
    const { answer } = show("");
    expect(shown()).toBe("Reading maps…");
    await answer();
    expect(shown()).toBe("Host chooses in OA");
  });

  it("stops saying so when the list will not load", async () => {
    const { refuse } = show("");
    await refuse();
    expect(shown()).toBe("Host chooses in OA");
  });

  it("keeps a map picked before the list was read again", async () => {
    const { answer, onChange } = show("Shew Drop");
    expect(shown()).toBe("Reading maps…");
    await answer();
    expect(shown()).toBe("Shew Drop");
    expect(onChange).not.toHaveBeenCalledWith("");
  });
});
