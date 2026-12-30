// @vitest-environment happy-dom

/**
 * Which layout a one-row toolbar picks (#7522). happy-dom lays nothing out, so
 * the row's width and its children's are stubbed.
 */

import { act, cleanup, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SLACK, useRowLayout } from "./useRowLayout";

/** The width of the controls in each layout, beside 20px for the search box. */
const CONTROLS = { wide: 480, medium: 280, narrow: 80 };

let rowWidth = 0;
let extra = 0;
let resized: () => void = () => {};
const drawn: string[] = [];

function Row({ contents = "en" }: { contents?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const { layout, measuring } = useRowLayout(ref, contents);
  drawn.push(`${layout}${measuring ? " measuring" : ""}`);
  return (
    <div ref={ref} data-testid="row" data-layout={layout}>
      <span data-width={CONTROLS[layout]} />
      <span {...SLACK} style={{ minWidth: "20px" }} />
      {/* What a Radix select leaves beside itself, which takes no room. */}
      <span data-width={1} style={{ position: "absolute" }} />
    </div>
  );
}

function resizeTo(width: number) {
  rowWidth = width;
  act(() => resized());
}
const layout = () => screen.getByTestId("row").dataset.layout;

beforeEach(() => {
  rowWidth = 0;
  extra = 0;
  drawn.length = 0;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
    () => rowWidth,
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      return new DOMRect(0, 0, Number(this.dataset.width ?? 0) + extra, 0);
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the row layout", () => {
  it("is the widest that fits, to the pixel", () => {
    rowWidth = 1000;
    render(<Row />);
    for (const [width, expected] of [
      [1000, "wide"],
      [500, "wide"],
      [499, "medium"],
      [300, "medium"],
      [299, "narrow"],
      [100, "narrow"],
      [300, "medium"],
      [500, "wide"],
    ] as const) {
      resizeTo(width);
      expect(layout()).toBe(expected);
    }
  });

  it("measures each layout once, and never again on a resize", () => {
    rowWidth = 1000;
    render(<Row />);
    expect(drawn.filter((entry) => entry.endsWith("measuring"))).toEqual([
      "wide measuring",
      "medium measuring",
    ]);
    drawn.length = 0;
    resizeTo(400);
    resizeTo(200);
    expect(drawn).toEqual(["medium", "narrow"]);
  });

  it("measures again when what is in the row changes, such as the language", () => {
    rowWidth = 520;
    const { rerender } = render(<Row />);
    expect(layout()).toBe("wide");
    extra = 100;
    rerender(<Row contents="de" />);
    expect(layout()).toBe("medium");
  });

  it("waits for the row to have a width before it measures", () => {
    render(<Row />);
    expect(drawn).toEqual(["wide"]);
    resizeTo(200);
    expect(layout()).toBe("narrow");
  });
});
