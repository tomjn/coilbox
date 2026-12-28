// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const openUrl = vi.hoisted(() => vi.fn(async (_url: string) => {}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));

import { ServerMessageBoxDialog } from "./ServerMessageBoxDialog";

afterEach(() => {
  cleanup();
  openUrl.mockClear();
});

function draw(text: string) {
  render(
    <ServerMessageBoxDialog
      text={text}
      serverName={null}
      onDismiss={() => {}}
    />,
  );
}

it("opens the address without the punctuation around it", () => {
  draw("Read the rules (https://example.com/rules).");
  fireEvent.click(
    screen.getByRole("button", { name: "https://example.com/rules" }),
  );
  expect(openUrl).toHaveBeenCalledWith("https://example.com/rules");
  expect(screen.getByRole("dialog").textContent).toContain(
    "Read the rules (https://example.com/rules).",
  );
});

it("keeps the order of an address whatever the text around it", () => {
  draw("ראה https://example.com/rules עכשיו");
  const link = screen.getByText("https://example.com/rules");
  expect(link.tagName).toBe("BDI");
  expect(link.getAttribute("dir")).toBe("ltr");
});

it("shows markup and other schemes as plain text", () => {
  const text = "<img src=x onerror=alert(1)> javascript:alert(1) file:///etc";
  draw(text);
  expect(screen.getByText(text)).toBeTruthy();
  expect(screen.queryByRole("img")).toBeNull();
});
