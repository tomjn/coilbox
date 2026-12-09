// @vitest-environment happy-dom

/**
 * A skin's panel frame (issue #5798): what it is given, what it obeys and what
 * it ignores. The frame's document is built by `panelDocument`, whose own tests
 * cover its text.
 */

import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

const quit = vi.fn();
vi.mock("../general/quit", () => ({ quitApp: () => quit() }));
vi.mock("@picoframe/frame", () => ({
  useTheme: () => ({ resolved: "dark", accent: "default", base: "zinc" }),
}));
vi.mock("./activeSkin", () => ({ activeSkinId: () => "s1" }));
vi.mock("./panelPlatform", () => ({ panelsRun: () => true }));
const read = vi.fn(async () => ({
  text: "<!doctype html><head></head><body><canvas></canvas></body>",
  ok: true,
}));
vi.mock("../profile/fileSource", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../profile/fileSource")>()),
  readSourceFile: () => read(),
}));

import SkinPanel from "./SkinPanel";

afterEach(() => {
  cleanup();
  quit.mockClear();
});

async function renderPanel() {
  render(
    <MemoryRouter initialEntries={["/"]}>
      <Routes>
        <Route path="/" element={<SkinPanel path="panels/title.html" />} />
        <Route path="/battles" element={<p>battles page</p>} />
      </Routes>
    </MemoryRouter>,
  );
  const frame = await waitFor(() => {
    const el = document.querySelector("iframe");
    if (!el?.contentWindow) throw new Error("no frame yet");
    return el;
  });
  return frame;
}

function post(data: unknown, source: MessageEventSource | null) {
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { data, source }));
  });
}

describe("SkinPanel", () => {
  it("draws the skin's file in a frame that may run scripts and nothing else", async () => {
    const frame = await renderPanel();
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    const doc = frame.getAttribute("srcdoc") ?? "";
    expect(doc).toContain("Content-Security-Policy");
    expect(doc).toContain("<canvas></canvas>");
  });

  it("goes to the route a navigate message from its frame names", async () => {
    const frame = await renderPanel();
    post(
      { coilbox: 1, action: "navigate", route: "battles" },
      frame.contentWindow,
    );
    expect(await screen.findByText("battles page")).toBeTruthy();
  });

  it("quits on a quit message from its frame", async () => {
    const frame = await renderPanel();
    post({ coilbox: 1, action: "quit" }, frame.contentWindow);
    expect(quit).toHaveBeenCalledOnce();
  });

  it("ignores a message from a frame it did not make, and an unknown action", async () => {
    const frame = await renderPanel();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    // Another window, as a frame Coilbox did not make would be.
    const stranger = { postMessage: () => {} } as unknown as Window;
    post({ coilbox: 1, action: "quit" }, stranger);
    post({ coilbox: 1, action: "quit" }, null);
    post({ coilbox: 1, action: "quit" }, window);
    post({ coilbox: 1, action: "delete-everything" }, frame.contentWindow);
    expect(quit).not.toHaveBeenCalled();
    expect(screen.queryByText("battles page")).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("tells its frame the theme once it has loaded", async () => {
    document.documentElement.style.setProperty("--primary", "22 100% 59%");
    const frame = await renderPanel();
    const send = vi.fn();
    Object.defineProperty(frame, "contentWindow", {
      value: { postMessage: send },
    });
    act(() => {
      frame.dispatchEvent(new Event("load"));
    });
    expect(send).toHaveBeenCalledWith(
      {
        coilbox: 1,
        type: "theme",
        mode: "dark",
        colors: expect.objectContaining({ "--primary": "22 100% 59%" }),
      },
      "*",
    );
    document.documentElement.style.removeProperty("--primary");
  });
});
