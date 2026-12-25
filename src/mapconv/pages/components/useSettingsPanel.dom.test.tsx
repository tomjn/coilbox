// @vitest-environment happy-dom
/** Whether the Compile page's settings are on screen, and what is saved of it
 *  (issue #6652). */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useSettingsPanel } from "./useSettingsPanel";

const KEY = "coilbox.lego.panel.mapconv.compile";
const panel = { current: null as HTMLElement | null };

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  panel.current = null;
});

function setup(narrow: boolean, chosen = true) {
  if (!chosen) localStorage.setItem(KEY, "false");
  const { result, rerender } = renderHook(
    (tight: boolean) => useSettingsPanel(tight, panel),
    { initialProps: narrow },
  );
  return {
    open: () => result.current.open,
    run: (
      what: "toggle" | "openForTool" | "openToShow" | "toolPutDown",
    ): boolean => {
      act(() => result.current[what]());
      return result.current.open;
    },
    resize: (tight: boolean) => {
      rerender(tight);
      return result.current.open;
    },
    saved: () => localStorage.getItem(KEY),
  };
}

describe("on a wide page", () => {
  it("is open at first, and the button's choice is saved", () => {
    const s = setup(false);
    expect(s.open()).toBe(true);
    expect(s.run("toggle")).toBe(false);
    expect(s.saved()).toBe("false");
    expect(s.run("toggle")).toBe(true);
    expect(s.saved()).toBe("true");
  });

  it("is opened by a tool until the tool is put down, and saves nothing", () => {
    const s = setup(false, false);
    expect(s.open()).toBe(false);
    expect(s.run("openForTool")).toBe(true);
    expect(s.run("toolPutDown")).toBe(false);
    expect(s.saved()).toBe("false");
  });

  it("stays hidden once the author hides it, until a tool is chosen again", () => {
    const s = setup(false);
    s.run("openForTool");
    expect(s.run("toggle")).toBe(false);
    expect(s.run("toolPutDown")).toBe(false);
    expect(s.run("openForTool")).toBe(true);
  });

  it("stays after the tool when a problem was shown in it", () => {
    const s = setup(false, false);
    s.run("openForTool");
    expect(s.run("openToShow")).toBe(true);
    expect(s.run("toolPutDown")).toBe(true);
    expect(s.saved()).toBe("false");
  });

  it("stays after the tool when the author had it open", () => {
    const s = setup(false);
    s.run("openForTool");
    expect(s.run("toolPutDown")).toBe(true);
  });
});

describe("on a narrow page", () => {
  it("is hidden until asked for, and saves nothing", () => {
    const s = setup(true);
    expect(s.open()).toBe(false);
    expect(s.run("toggle")).toBe(true);
    expect(s.run("toolPutDown")).toBe(true);
    expect(s.run("toggle")).toBe(false);
    expect(s.saved()).toBeNull();
  });

  it("is opened by a tool, and gives the map its room back after", () => {
    const s = setup(true);
    expect(s.run("openForTool")).toBe(true);
    expect(s.run("toolPutDown")).toBe(false);
    expect(s.run("openToShow")).toBe(true);
    expect(s.run("toolPutDown")).toBe(true);
    expect(s.saved()).toBeNull();
  });
});

describe("a page that gets narrow and wide again", () => {
  it("hides the settings and brings them back", () => {
    const s = setup(false);
    expect(s.resize(true)).toBe(false);
    expect(s.resize(false)).toBe(true);
    expect(s.saved()).toBeNull();
  });

  it("forgets what the author asked for, and keeps what a tool did", () => {
    const s = setup(true, false);
    s.run("toggle");
    expect(s.resize(false)).toBe(false);
    s.run("openForTool");
    expect(s.resize(true)).toBe(true);
    expect(s.run("toolPutDown")).toBe(false);
  });

  it("keeps the settings while one of their fields is in use", () => {
    const aside = document.createElement("aside");
    const field = document.createElement("input");
    aside.append(field);
    document.body.append(aside);
    panel.current = aside;
    const s = setup(false, false);
    s.run("openToShow");
    field.focus();
    expect(s.resize(true)).toBe(true);
    expect(s.resize(false)).toBe(true);
    field.blur();
    expect(s.resize(true)).toBe(false);
  });
});
