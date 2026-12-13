// @vitest-environment happy-dom

/**
 * A player whose only content folder is read only, as with a Beyond All Reason
 * or Zero-K install on its own (issue #5889). The setup card, the content state
 * and the download settings are real, so this follows the folder from the offer
 * to being where downloads go.
 */

import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContentRoot } from "../../bindings";

const h = vi.hoisted(() => ({
  settings: new Map<string, unknown>(),
  roots: [] as unknown[],
}));

vi.mock("@picoframe/frame", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribers = new Set<() => void>();
  return {
    useSetting: (key: string, fallback: unknown) => {
      const value = useSyncExternalStore(
        (fn) => {
          subscribers.add(fn);
          return () => subscribers.delete(fn);
        },
        () => (h.settings.has(key) ? h.settings.get(key) : fallback),
      );
      const set = (next: unknown) => {
        h.settings.set(key, next);
        for (const fn of subscribers) fn();
      };
      return [value, set];
    },
    Button: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
      <button type="button" {...props} />
    ),
    cn: (...parts: unknown[]) => parts.filter(Boolean).join(" "),
  };
});

const state = () => ({ schemaVersion: 1, roots: h.roots as ContentRoot[] });

vi.mock("../../bindings", async (original) => ({
  ...(await original<typeof import("../../bindings")>()),
  contentStateLoad: vi.fn(async () => ({ state: state() })),
  contentCandidates: vi.fn(async () => ({
    candidates: [{ path: "/home/.spring", origin: "prd-default" }],
  })),
  contentCreateStandardRoot: vi.fn(async () => {
    h.roots = [...h.roots, root("own", "/home/.spring", false)];
    return { state: state() };
  }),
}));
vi.mock("@/hub/config", () => ({ useTrustedHubUrl: () => null }));
vi.mock("../../../profile/profile", () => ({ getProfileRoot: () => "" }));
vi.mock("../../getStartedOffer", () => ({
  GetStartedOfferContext: ({ children }: { children: ReactNode }) => children,
  useCollectGetStartedOffer: () => null,
}));
vi.mock("./GetStartedCard", () => ({ GetStartedCard: () => null }));

import { useWriteRootPath } from "../../../downloads/config";
import { DownloadQueueProvider } from "../../../downloads/DownloadQueueProvider";
import { resetContentState } from "../../contentState";
import { SetupCard } from "./SetupCard";

function root(id: string, path: string, readOnly: boolean): ContentRoot {
  return {
    id,
    path,
    source: "auto",
    kind: "data",
    origins: [],
    exists: true,
    valid: true,
    portable: false,
    readOnly,
    counts: { engines: 1, maps: 0, games: 0, packages: 0 },
    engines: [
      {
        id: `${id}-engine`,
        rootPath: path,
        path: `${path}/engine/x`,
        executable: "spring",
        version: "1",
      },
    ],
  };
}

afterEach(() => {
  cleanup();
  resetContentState();
  h.settings.clear();
});

describe("SetupCard with only a read only folder", () => {
  it("offers the standard folder, and downloads then go there", async () => {
    h.roots = [root("bar", "/games/bar", true)];
    h.settings.set("downloads.config", {
      rapidRepos: [],
      writeRootId: "bar",
    });

    render(
      <MemoryRouter>
        <DownloadQueueProvider>
          <SetupCard />
        </DownloadQueueProvider>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByText("Create folder at /home/.spring"));

    await waitFor(() =>
      expect(screen.queryByText("Set up Coilbox")).toBeNull(),
    );
    const { result } = renderHook(() => useWriteRootPath());
    expect(result.current).toBe("/home/.spring");
  });
});
