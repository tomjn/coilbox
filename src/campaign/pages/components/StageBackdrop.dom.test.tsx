// @vitest-environment happy-dom
/**
 * The backdrop for a map nothing has a picture of, which has nothing to load.
 * The rest of the backdrop is tested through the Campaigns page.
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
vi.mock("../../../general/display", () => ({
  useReduceMotion: () => h.reduceMotion,
}));
vi.mock("../../../content/config", () => ({
  useUnitsyncMinimap: () => ({ url: null }),
}));
vi.mock("../../../play/config", () => ({
  usePreferredTarget: () => ({ target: null, loading: false }),
}));

import { type BackdropPicture, StageBackdrop } from "./StageBackdrop";

const art: BackdropPicture = {
  key: "a",
  art: { from: "cover", url: "a.png", video: false },
};
const missing: BackdropPicture = {
  key: "b",
  art: undefined,
  missingMap: { name: "Comet Catcher", size: { width: 12, height: 6 } },
};
const layers = () => screen.getAllByTestId("stage-backdrop");

beforeEach(() => {
  h.reduceMotion = false;
});
afterEach(cleanup);

describe("a map with no picture", () => {
  it("fades its outline in over the last picture", () => {
    const view = render(<StageBackdrop picture={art} />);
    view.rerender(<StageBackdrop picture={missing} />);
    expect(layers()).toHaveLength(2);
    expect(layers()[1].querySelector("svg")).toBeTruthy();
    expect(layers()[1].className).toContain("animate-");

    fireEvent.animationEnd(layers()[1]);
    expect(layers()).toHaveLength(1);
  });

  it("swaps at once with reduced motion on", () => {
    h.reduceMotion = true;
    const view = render(<StageBackdrop picture={art} />);
    view.rerender(<StageBackdrop picture={missing} />);
    expect(layers()).toHaveLength(1);
    expect(layers()[0].querySelector("svg")).toBeTruthy();
  });
});

describe("a window where no animation ends", () => {
  it("leaves one layer showing the selected picture", () => {
    vi.useFakeTimers();
    try {
      const view = render(<StageBackdrop picture={art} />);
      view.rerender(<StageBackdrop picture={missing} />);
      view.rerender(
        <StageBackdrop
          picture={{
            key: "d",
            art: { from: "cover", url: "d.png", video: false },
          }}
        />,
      );
      fireEvent.load(
        layers()[layers().length - 1].querySelector("img") as Element,
      );
      act(() => {
        vi.advanceTimersByTime(600);
      });
      expect(layers()).toHaveLength(1);
      expect(layers()[0].querySelector("img")?.getAttribute("src")).toBe(
        "d.png",
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the hub's picture of a map that is not installed", () => {
  it("is striped and dimmed", () => {
    render(
      <StageBackdrop
        picture={{
          key: "c",
          art: {
            from: "map",
            url: "hub.webp",
            video: false,
            notInstalled: true,
          },
        }}
      />,
    );
    const layer = layers()[0];
    expect(layer.querySelector("[data-not-installed]")).toBeTruthy();
    expect(layer.querySelector("img")?.className).toContain("saturate-");
  });

  it("is not striped for an installed map", () => {
    render(<StageBackdrop picture={art} />);
    expect(layers()[0].querySelector("[data-not-installed]")).toBeNull();
  });
});
