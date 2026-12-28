// @vitest-environment happy-dom
/** A save that fails late says so on its own engine's page (issue #7109). */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { EngineConfigWriteResult } from "../bindings";

const h = vi.hoisted(() => ({
  engine: "a",
  fail: (_: EngineConfigWriteResult) => {},
}));

vi.mock("../config", () => ({
  useEngineEditTarget: () => ({
    targets: [{}, {}],
    selected: { enginePath: h.engine, rootPath: "/data" },
    selectedKey: h.engine,
    setSelectedKey: () => {},
  }),
  useUnitsyncEngineConfig: () => ({
    data: {
      configPath: "/springsettings.cfg",
      writable: true,
      errors: [],
      settings: [
        {
          key: "Name",
          label: "Player name",
          category: "game",
          type: "string",
          value: "same",
          default: "",
        },
      ],
    },
    loading: false,
    error: null,
    run: () => {},
    write: () =>
      new Promise<EngineConfigWriteResult>((resolve) => {
        h.fail = resolve;
      }),
  }),
}));
vi.mock("./components/BrowserToolbar", () => ({ BrowserToolbar: () => null }));

import { EngineConfigPage } from "./EngineConfigPage";

afterEach(cleanup);

it("does not show one engine's failed save on another engine's page", async () => {
  const view = render(<EngineConfigPage category="game" />);
  const box = screen.getByRole("textbox");
  fireEvent.change(box, { target: { value: "other" } });
  fireEvent.blur(box);
  h.engine = "b";
  view.rerender(<EngineConfigPage category="game" />);
  await act(async () => h.fail({ ok: false, errors: ["disk full"] } as never));
  expect(screen.queryByText(/disk full/)).toBeNull();
  expect(screen.getByRole<HTMLInputElement>("textbox").value).toBe("same");
});
