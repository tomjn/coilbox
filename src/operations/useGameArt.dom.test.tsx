// @vitest-environment happy-dom

/**
 * The picture behind New operation (issue #6819). A banner that does not load
 * gives way to the generated picture for its own game and for no other.
 */

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const BANNERS = vi.hoisted(
  () =>
    ({ A: "a-banner.png", B: "b-banner.png" }) as Record<
      string,
      string | undefined
    >,
);

vi.mock("../play/config", () => ({
  usePreferredTarget: () => ({ target: null, loading: false }),
}));
vi.mock("../content/config", () => ({
  useUnitsyncScan: () => ({ data: null, error: null, cancelled: false }),
  useUnitsyncGameHeaders: () => ({ headers: new Map(), loading: false }),
}));
vi.mock("../content/branding", () => ({
  useBrandingCatalogState: () => ({ entries: [], loading: false }),
  useBrandingImageState: (urls: string[] | undefined) => ({
    src: urls?.[0],
    loading: false,
  }),
}));
vi.mock("../content/gameIcon", () => ({ gameIconArt: () => ({}) }));
vi.mock("../hub/gameIcons", () => ({
  useHubGameArtUrl: (game: string) => BANNERS[game],
}));
vi.mock("../home/useThemeColor", () => ({
  useThemeColor: () => "rgb(1, 2, 3)",
}));
vi.mock("./pictures", () => ({ useOperationPicture: () => undefined }));

import { useGameArt } from "./useOperationArt";

afterEach(cleanup);

it("shows the next game's banner after one game's banner failed", () => {
  const { result, rerender } = renderHook(({ game }) => useGameArt(game), {
    initialProps: { game: "A" },
  });
  expect(result.current).toMatchObject({ from: "banner", url: BANNERS.A });

  act(() => result.current?.onError());
  expect(result.current?.from).toBe("generated");

  rerender({ game: "B" });
  expect(result.current).toMatchObject({ from: "banner", url: BANNERS.B });
});
