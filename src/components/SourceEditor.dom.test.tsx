// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { SourceEditor } from "./SourceEditor";

afterEach(cleanup);

const LINES = ["one", "two", "three"];
const NO_MATCHES: never[] = [];

function editor(dimmedLines?: Set<number>) {
  return (
    <SourceEditor
      id="script"
      value={LINES.join("\n")}
      placeholder="Script"
      lines={LINES}
      matches={NO_MATCHES}
      activeMatch={null}
      dimmedLines={dimmedLines}
    />
  );
}

it("fades the right lines when coverage is turned on in a scrolled script", () => {
  const { rerender } = render(editor());
  const box = screen.getByRole("textbox");
  box.scrollTop = 200;
  box.scrollLeft = 30;

  rerender(editor(new Set([1])));

  // The layer that fades lines is drawn over the text, so it follows the box.
  const dim = box.nextElementSibling;
  expect(dim?.textContent).toBe(LINES.join(""));
  expect(dim?.scrollTop).toBe(200);
  expect(dim?.scrollLeft).toBe(30);
});
