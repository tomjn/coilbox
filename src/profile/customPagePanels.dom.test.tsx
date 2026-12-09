// @vitest-environment happy-dom

/** `@panel/<path>` lines on a skin's page (issue #5799). */

import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

const { run } = vi.hoisted(() => ({ run: vi.fn(() => true) }));
vi.mock("@picoframe/plugin-sdk", () => ({
  defineCommand: () => async () => ({}),
}));
vi.mock("./widgets", () => ({ PageWidget: () => null }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("../skins/panelPlatform", () => ({ panelsRun: run }));
// The panel itself is covered by `../skins/SkinPanel.dom.test.tsx`.
vi.mock("../skins/SkinPanel", () => ({
  default: (props: {
    path: string;
    className?: string;
    style?: { height?: number };
  }) => (
    <div
      data-testid="panel"
      data-path={props.path}
      data-height={props.style?.height}
      className={props.className}
    />
  ),
}));

import { MarkdownPage } from "./CustomPage";
import { skinFiles } from "./fileSource";

function renderPage(body: string, source = skinFiles("s1")) {
  return render(
    <MemoryRouter>
      <MarkdownPage
        page={{
          route: "pages/skin/app",
          title: "App",
          nav: true,
          order: 0,
          body,
          source,
        }}
      />
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  run.mockReturnValue(true);
});

describe("a panel line on a skin's page", () => {
  it("gives a panel that is the whole page the whole page", () => {
    renderPage("\n@panel/panels/app.html\n");
    const panel = screen.getByTestId("panel");
    expect(panel.dataset.path).toBe("panels/app.html");
    expect(panel.className).toContain("h-full");
    expect(panel.dataset.height).toBeUndefined();
    expect(document.querySelector("article")).toBeNull();
  });

  it("draws a line with a height among the page's other content", () => {
    renderPage("# Title\n\n@panel/panels/app.html 320\n\nAfter.");
    expect(screen.getByTestId("panel").dataset.height).toBe("320");
    expect(screen.getByText("Title")).toBeTruthy();
    expect(screen.getByText("After.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows an error for a line with no height beside other content", () => {
    renderPage("# Title\n\n@panel/panels/app.html");
    expect(screen.queryByTestId("panel")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain(
      "@panel/panels/app.html 320",
    );
  });

  it("says so where panels do not run", () => {
    run.mockReturnValue(false);
    renderPage("@panel/panels/app.html");
    expect(screen.queryByTestId("panel")).toBeNull();
    expect(screen.getByText(/does not run on Linux/)).toBeTruthy();
  });

  it("leaves the line as text on a distribution's page", () => {
    renderPage("@panel/panels/app.html", { kind: "profile" } as never);
    expect(screen.queryByTestId("panel")).toBeNull();
    expect(screen.getByText("@panel/panels/app.html")).toBeTruthy();
  });
});
