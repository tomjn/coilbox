// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Licences } from "../licences";

const openUrl = vi.hoisted(() => vi.fn(async (_: string) => {}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));

const LICENCES: Licences = {
  own: 0,
  texts: ["Coilbox's text", "Shared text", "Picture text"],
  code: [
    {
      name: "alpha",
      version: "1.2.3",
      licence: "MIT",
      url: "https://example.org/alpha",
      texts: [1],
    },
    {
      name: "beta",
      version: "2.0.0",
      licence: "Apache-2.0",
      url: "file:///etc/passwd",
      texts: [1],
    },
    {
      name: "gamma",
      version: "0.1.0",
      licence: "MIT",
      url: "https://example.org/gamma",
      texts: [],
    },
  ],
  programs: [
    {
      name: "library",
      licence: null,
      usedBy: "program",
      url: "https://example.org/library",
      texts: [],
    },
  ],
  assets: [
    {
      name: "Painting",
      by: "Somebody",
      licence: "CC-BY-SA-4.0",
      url: "https://example.org/painting",
      texts: [2],
    },
  ],
};

async function show(response: Partial<Response>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => response),
  );
  // Fresh, because the module keeps the list it read.
  vi.resetModules();
  const { default: LicencesPage } = await import("./LicencesPage");
  render(
    <MemoryRouter>
      <LicencesPage />
    </MemoryRouter>,
  );
}

const search = (value: string) =>
  fireEvent.change(screen.getByLabelText("Search licences"), {
    target: { value },
  });
const tab = (name: RegExp) =>
  fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });

describe("LicencesPage", () => {
  beforeEach(() => openUrl.mockClear());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const ok = { ok: true, json: async () => LICENCES };

  it("opens the licence text of an entry when it is clicked", async () => {
    await show(ok);
    const alpha = await screen.findByRole("button", { name: /alpha 1\.2\.3/ });
    expect(screen.queryByText("Shared text")).toBeNull();
    fireEvent.click(alpha);
    expect(screen.getByText("Shared text")).toBeTruthy();
  });

  it("shows coilbox's own licence", async () => {
    await show(ok);
    fireEvent.click(await screen.findByRole("button", { name: /^Coilbox/ }));
    expect(screen.getByText("Coilbox's text")).toBeTruthy();
  });

  it("opens a web address only", async () => {
    await show(ok);
    fireEvent.click(await screen.findByRole("button", { name: /alpha/ }));
    fireEvent.click(screen.getByRole("button", { name: /example\.org/ }));
    expect(openUrl).toHaveBeenCalledWith("https://example.org/alpha");
    fireEvent.click(screen.getByRole("button", { name: /beta/ }));
    expect(screen.queryByText(/etc\/passwd/)).toBeNull();
  });

  it("searches all three lists at once", async () => {
    await show(ok);
    await screen.findByRole("button", { name: /alpha/ });
    search("mit");
    expect(screen.queryByRole("button", { name: /beta/ })).toBeNull();
    expect(
      screen.getByRole("tab", { name: /Code libraries/ }).textContent,
    ).toBe("Code libraries2");
    search("somebody");
    expect(screen.getByText("Nothing here matches “somebody”.")).toBeTruthy();
    tab(/Pictures/);
    expect(screen.getByRole("button", { name: /Painting/ })).toBeTruthy();
    expect(screen.getByText("By Somebody")).toBeTruthy();
  });

  it("says so when an entry has no licence or no text", async () => {
    await show(ok);
    fireEvent.click(await screen.findByRole("button", { name: /gamma/ }));
    expect(screen.getByText("gamma comes with no licence text.")).toBeTruthy();
    tab(/Programs/);
    expect(screen.getByText("No licence given")).toBeTruthy();
    expect(screen.getByText("Used by program")).toBeTruthy();
  });

  it("says so when the list cannot be read", async () => {
    await show({ ok: false, status: 500 });
    expect((await screen.findByRole("alert")).textContent).toContain(
      "could not be read",
    );
  });
});
