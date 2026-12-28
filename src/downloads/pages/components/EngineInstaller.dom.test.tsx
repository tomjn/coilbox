// @vitest-environment happy-dom
/**
 * Only the list of the chosen source is shown, whatever order the lists arrive
 * in (issue #6741). Install asks the chosen source for the row's version, so a
 * row from the other source asks for the wrong download.
 */
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const lists = vi.hoisted(() => ({
  loadRecoilEngines: vi.fn(),
  loadSpringfilesEngines: vi.fn(),
}));

vi.mock("../../engineLists", () => lists);
vi.mock("../../config", () => ({
  useWriteRoot: () => ({ path: "/content", loading: false }),
}));
vi.mock("../../../content/replayAnalysisOffer", () => ({
  useInstalledEngines: () => [],
}));
vi.mock("../../DownloadQueueProvider", () => ({
  identityOf: () => "id",
  useDownloadQueue: () => ({
    enqueue: vi.fn(),
    itemFor: () => null,
    active: null,
  }),
}));
/** Radix's select opens on pointer events happy-dom does not lay out. */
vi.mock("@/components/OptionSelect", () => ({
  OptionSelect: ({
    value,
    onValueChange,
    options,
  }: {
    value: string;
    onValueChange: (value: string) => void;
    options: { value: string; label: string }[];
  }) => (
    <select value={value} onChange={(e) => onValueChange(e.target.value)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));

const { EngineInstaller } = await import("./EngineInstaller");

const recoil = {
  platform: "macos",
  releases: [
    { version: "2025.06.1", size: 1, prerelease: false, assetUrl: "https://x" },
  ],
};
const springfiles = {
  platform: "macos",
  listsThisPlatform: true,
  engines: [{ name: "Spring", version: "105.0", size: 1, filename: "s.7z" }],
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function show() {
  return render(
    <I18nProvider i18n={i18n}>
      <MemoryRouter>
        <EngineInstaller />
      </MemoryRouter>
    </I18nProvider>,
  );
}

async function pickSpringfiles() {
  await act(async () => {
    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "springfiles" },
    });
  });
}

function expectOnlySpringfiles() {
  expect(screen.getByText("Spring 105.0")).toBeTruthy();
  expect(screen.queryByText("2025.06.1")).toBeNull();
}

beforeEach(() => {
  i18n.loadAndActivate({ locale: "en", messages: {} });
  lists.loadRecoilEngines.mockReset();
  lists.loadSpringfilesEngines.mockReset();
});
afterEach(cleanup);

it("keeps the chosen source's list when the first source's list lands late", async () => {
  const late = deferred<typeof recoil>();
  lists.loadRecoilEngines.mockReturnValue(late.promise);
  lists.loadSpringfilesEngines.mockResolvedValue(springfiles);
  show();
  await pickSpringfiles();
  expectOnlySpringfiles();

  await act(async () => late.resolve(recoil));

  expectOnlySpringfiles();
});

it("keeps the chosen source's list when a refresh of the other source finishes", async () => {
  const late = deferred<typeof recoil>();
  lists.loadRecoilEngines.mockImplementation((refresh = false) =>
    refresh ? late.promise : Promise.resolve(recoil),
  );
  lists.loadSpringfilesEngines.mockResolvedValue(springfiles);
  show();
  await screen.findByText("2025.06.1");
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await pickSpringfiles();
  expectOnlySpringfiles();

  await act(async () => late.resolve(recoil));

  expectOnlySpringfiles();
});

it("does not show the first source's failure over the chosen source's list", async () => {
  const late = deferred<typeof recoil>();
  lists.loadRecoilEngines.mockReturnValue(late.promise);
  lists.loadSpringfilesEngines.mockResolvedValue(springfiles);
  show();
  await pickSpringfiles();

  await act(async () => late.reject(new Error("GitHub said no")));

  expectOnlySpringfiles();
  expect(screen.queryByText("GitHub said no")).toBeNull();
});

it("stays loading while the chosen source's list is still on its way", async () => {
  const late = deferred<typeof recoil>();
  const chosen = deferred<typeof springfiles>();
  lists.loadRecoilEngines.mockReturnValue(late.promise);
  lists.loadSpringfilesEngines.mockReturnValue(chosen.promise);
  show();
  await pickSpringfiles();

  await act(async () => late.resolve(recoil));
  expect(screen.getByText("Loading engines…")).toBeTruthy();
  expect(screen.queryByText("2025.06.1")).toBeNull();

  await act(async () => chosen.resolve(springfiles));
  expectOnlySpringfiles();
  expect(screen.queryByText("Loading engines…")).toBeNull();
});
