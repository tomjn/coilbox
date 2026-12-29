import { beforeEach, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => 1) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => {}) }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: vi.fn() }));

const { flushBeforeExit, onBeforeExit } = await import("./beforeExit");

beforeEach(() => {
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", new EventTarget());
  return () => vi.unstubAllGlobals();
});

it("waits for what is added while it waits", async () => {
  // A page that is left as the app closes: its own answer comes at once, and what it still
  // has to write is added in the same moment.
  let leave = () => {};
  let write = () => {};
  const page = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        leave = resolve;
      }),
  );
  const rest = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        write = resolve;
      }),
  );
  const stopPage = onBeforeExit(page);
  const closed = vi.fn();
  const done = flushBeforeExit().then(closed);
  stopPage();
  const stopRest = onBeforeExit(rest);
  leave();
  await vi.waitFor(() => expect(rest).toHaveBeenCalled());
  expect(closed).not.toHaveBeenCalled();
  write();
  await done;
  expect(page).toHaveBeenCalledTimes(1);
  expect(rest).toHaveBeenCalledTimes(1);
  stopRest();
});

it("goes on where one fails", async () => {
  const second = vi.fn();
  const stops = [
    onBeforeExit(() => Promise.reject(new Error("full"))),
    onBeforeExit(second),
  ];
  await flushBeforeExit();
  expect(second).toHaveBeenCalledTimes(1);
  for (const stop of stops) stop();
});
