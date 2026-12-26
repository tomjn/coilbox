// @vitest-environment happy-dom
/**
 * An enlarged screenshot is a dialog, so Escape closes it and the focus goes
 * back to the thumbnail it came from (issue #6811).
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../branding", () => ({
  useBrandingImage: (urls: string[]) => urls[0],
}));

const { BrandingScreenshots } = await import("./BrandingScreenshots");

afterEach(cleanup);

function enlarge(caption?: string) {
  render(<BrandingScreenshots shots={[{ urls: ["data:shot"], caption }]} />);
  const thumb = screen.getByRole("button");
  fireEvent.click(thumb);
  return thumb;
}

describe("an enlarged screenshot", () => {
  it("closes on Escape and gives the focus back", async () => {
    const thumb = enlarge("A base at night");
    expect(
      screen.getByRole("dialog", { name: "A base at night" }),
    ).toBeTruthy();

    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(thumb));
  });

  it.each(["the button", "the background"])("closes on %s", async (where) => {
    enlarge();
    const dialog = screen.getByRole("dialog", { name: "Screenshot" });

    fireEvent.click(
      where === "the button"
        ? screen.getByRole("button", { name: "Close" })
        : dialog,
    );

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
