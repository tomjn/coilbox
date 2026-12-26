// @vitest-environment happy-dom

/**
 * What the new-project drawer says about an empty game list when the scan's
 * unitsync `Init` failed (issue #3398).
 */

import { msg } from "@lingui/core/macro";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { i18n } from "@/i18n";
import { ProjectDetailsDrawer } from "./ProjectDetailsDrawer";

afterEach(() => {
  cleanup();
  i18n.loadAndActivate({ locale: "en", messages: {} });
});

function renderDrawer(scanFailure?: string) {
  render(
    <ProjectDetailsDrawer
      open
      onOpenChange={() => {}}
      games={[]}
      scanning={false}
      scanFailure={scanFailure}
      existing={[]}
      onSubmit={() => {}}
    />,
  );
}

describe("ProjectDetailsDrawer with no games listed", () => {
  it("says the scan failed, not that no games are installed", () => {
    renderDrawer("no space left");
    expect(screen.queryByText(/No games are installed/)).toBeNull();
    expect(screen.getByText(/no space left/)).toBeTruthy();
  });

  it("says no games are installed when the scan answered", () => {
    renderDrawer(undefined);
    expect(screen.getByText(/No games are installed/)).toBeTruthy();
  });
});

describe("ProjectDetailsDrawer in another language", () => {
  it("translates the noun of a failed scan", () => {
    i18n.loadAndActivate({
      locale: "de",
      messages: { [msg`games`.id]: "Spiele" },
    });
    renderDrawer("no space left");
    expect(
      screen.getByText("The scan failed, so no Spiele are listed"),
    ).toBeTruthy();
  });
});
