// @vitest-environment happy-dom
/**
 * A scan whose unitsync Init failed has not said what is installed (issue
 * #3423), so the game list must show the failure and not say no games are
 * installed.
 */
import { msg } from "@lingui/core/macro";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { i18n } from "@/i18n";
import { GameList } from "./GameModelDrawer";

afterEach(() => {
  cleanup();
  i18n.loadAndActivate({ locale: "en", messages: {} });
});

describe("GameList", () => {
  it("shows the failure and not an empty install when the scan failed", () => {
    render(
      <GameList
        games={[]}
        loading={false}
        error="no space left on device"
        onPick={() => {}}
      />,
    );
    expect(screen.getByText(/no space left on device/)).toBeTruthy();
    expect(screen.queryByText(/No games are installed/)).toBeNull();
  });

  it("still says no games are installed when the scan answered empty", () => {
    render(
      <GameList games={[]} loading={false} error={null} onPick={() => {}} />,
    );
    expect(screen.getByText(/No games are installed/)).toBeTruthy();
  });
});

describe("GameList in another language", () => {
  it("translates the noun of a failed scan", () => {
    i18n.loadAndActivate({
      locale: "de",
      messages: { [msg`games`.id]: "Spiele" },
    });
    render(
      <GameList
        games={[]}
        loading={false}
        error="no space left on device"
        onPick={() => {}}
      />,
    );
    expect(
      screen.getByText("The scan failed, so no Spiele are listed"),
    ).toBeTruthy();
  });
});
