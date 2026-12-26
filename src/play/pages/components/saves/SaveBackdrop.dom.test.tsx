// @vitest-environment happy-dom
/**
 * The Save games backdrop (issue #6379) shows the picture of the selected save
 * and nothing else, with no animation or transition ever ending: a window nobody
 * can see runs none.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ reduceMotion: false }));
vi.mock("../../../../general/display", () => ({
  useReduceMotion: () => h.reduceMotion,
}));

import { SaveBackdrop } from "./SaveBackdrop";

const pic = (name: string, map = true) => ({ url: `${name}.png`, map });

/** The pictures the backdrop shows, bottom layer first. */
const layers = () =>
  screen
    .queryAllByTestId("save-backdrop")
    .map((layer) => layer.querySelector("img")?.getAttribute("src"));

/** The picture still being loaded, if one is. */
const loading = () =>
  screen.queryByTestId("save-backdrop-loader")?.getAttribute("src");

/** The picture the page asked for finishes loading. */
const finishLoading = () =>
  fireEvent.load(screen.getByTestId("save-backdrop-loader"));

beforeEach(() => {
  h.reduceMotion = false;
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("SaveBackdrop", () => {
  it("shows nothing until the first picture has loaded", () => {
    render(<SaveBackdrop picture={pic("a")} />);
    expect(layers()).toEqual([]);
    expect(loading()).toBe("a.png");
    finishLoading();
    expect(layers()).toEqual(["a.png"]);
  });

  it("is one layer showing the selected picture after switching twice, with no animation ever ending", () => {
    const { rerender } = render(<SaveBackdrop picture={pic("a")} />);
    finishLoading();
    rerender(<SaveBackdrop picture={pic("b")} />);
    finishLoading();
    // The last picture is still fading out, and the new one is not under it.
    expect(layers()).toEqual(["b.png", "a.png"]);
    rerender(<SaveBackdrop picture={pic("a")} />);
    finishLoading();
    expect(layers().at(0)).toBe("a.png");
    // No animationend or transitionend is ever sent. The timer alone clears it.
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(layers()).toEqual(["a.png"]);
  });

  it("starts each fade from an opaque picture when switching during a fade", () => {
    const { rerender } = render(<SaveBackdrop picture={pic("a")} />);
    finishLoading();
    rerender(<SaveBackdrop picture={pic("b")} />);
    finishLoading();
    const leaving = () => {
      const layer = screen
        .getAllByTestId("save-backdrop")
        .find((l) => l.hasAttribute("data-leaving"));
      return {
        src: layer?.querySelector("img")?.getAttribute("src"),
        faded: layer?.classList.contains("opacity-0"),
      };
    };
    // Long enough for the two frames before a fade, and not for its end.
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(leaving()).toEqual({ src: "a.png", faded: true });

    rerender(<SaveBackdrop picture={pic("c")} />);
    finishLoading();
    expect(leaving()).toEqual({ src: "b.png", faded: false });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(leaving()).toEqual({ src: "b.png", faded: true });
  });

  it("keeps the last picture while the next one is still loading", () => {
    const { rerender } = render(<SaveBackdrop picture={pic("a")} />);
    finishLoading();
    rerender(<SaveBackdrop picture={pic("b")} />);
    expect(layers()).toEqual(["a.png"]);
    expect(loading()).toBe("b.png");
  });

  it("drops a picture that is no longer wanted before it has loaded", () => {
    const { rerender } = render(<SaveBackdrop picture={pic("a")} />);
    finishLoading();
    rerender(<SaveBackdrop picture={pic("b")} />);
    rerender(<SaveBackdrop picture={pic("c")} />);
    expect(loading()).toBe("c.png");
    finishLoading();
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(layers()).toEqual(["c.png"]);
  });

  it("goes back to the current picture without loading anything", () => {
    const { rerender } = render(<SaveBackdrop picture={pic("a")} />);
    finishLoading();
    rerender(<SaveBackdrop picture={pic("b")} />);
    rerender(<SaveBackdrop picture={pic("a")} />);
    expect(loading()).toBeUndefined();
    expect(layers()).toEqual(["a.png"]);
  });

  it("keeps the last picture when there is no picture yet", () => {
    const { rerender } = render(<SaveBackdrop picture={pic("a")} />);
    finishLoading();
    rerender(<SaveBackdrop picture={undefined} />);
    expect(layers()).toEqual(["a.png"]);
  });

  it("swaps at once with reduced motion on", () => {
    h.reduceMotion = true;
    const { rerender } = render(<SaveBackdrop picture={pic("a")} />);
    finishLoading();
    rerender(<SaveBackdrop picture={pic("b")} />);
    finishLoading();
    expect(layers()).toEqual(["b.png"]);
  });

  it("draws a map twice and the bundled drawing once", () => {
    const { rerender } = render(<SaveBackdrop picture={pic("map")} />);
    finishLoading();
    expect(
      screen.getByTestId("save-backdrop").querySelectorAll("img"),
    ).toHaveLength(2);
    rerender(<SaveBackdrop picture={pic("drawing", false)} />);
    finishLoading();
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(
      screen.getByTestId("save-backdrop").querySelectorAll("img"),
    ).toHaveLength(1);
  });
});
