// @vitest-environment happy-dom

/**
 * The frame's drawer and moving between pages. One left open closes with its
 * page (issue #858), and one that a page opens as it appears stays open (issue
 * #7089), once for each time the player is sent there.
 */

import { DrawerHost, DrawerProvider, useDrawer } from "@picoframe/frame";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { type ReactNode, useEffect } from "react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HostRoomControl } from "@/direct/HostRoomControl";
import { LinkedRoomJoin } from "@/direct/LinkedRoomJoin";
import { HostBattleButton } from "@/multiplayer/battles/HostBattleButton";
import type { SkirmishDraft } from "@/play/drafts";
import { CloseDrawerOnNavigate } from "./drawer";

// Only whether a form is open is asked here. The real ones ask the router and
// read the installed content.
vi.mock("@/direct/HostRoomForm", () => ({
  HostRoomForm: () => <p>the form</p>,
}));
vi.mock("@/direct/JoinRoomForm", () => ({
  JoinRoomForm: () => <p>the form</p>,
}));
vi.mock("@/multiplayer/battles/HostBattleForm", () => ({
  HostBattleForm: () => <p>the form</p>,
}));

function OpensInAnEffect() {
  const { open } = useDrawer();
  useEffect(() => {
    open({ title: "On arrival", content: <p>the form</p> });
  }, [open]);
  return null;
}

const draft = {} as SkirmishDraft;
const target = { address: "192.168.1.45", port: 8200 };
const hostRoom = () => (
  <HostRoomControl
    room={null}
    heardOnNetwork={false}
    blocked={null}
    draft={draft}
    busy={false}
    error={null}
    onStart={async () => undefined}
    onStop={() => {}}
  />
);
const hostBattle = (disabled = false) => (
  <HostBattleButton
    disabled={disabled}
    relayAvailable={false}
    serverKey={null}
    onHost={async () => {}}
    autoOpen
  />
);
const joinRoom = () => (
  <LinkedRoomJoin target={target} blocked={null} onJoin={async () => {}} />
);

/** The app at a start page, with `page` at /battles. */
function appWith(page: ReactNode) {
  const router = createMemoryRouter([
    {
      element: (
        <DrawerProvider>
          <CloseDrawerOnNavigate>
            <Outlet />
            <DrawerHost />
          </CloseDrawerOnNavigate>
        </DrawerProvider>
      ),
      children: [
        { path: "/", element: <p>Start</p> },
        { path: "/battles", element: page },
        { path: "/battle", element: <p>Battle room</p> },
      ],
    },
  ]);
  render(<RouterProvider router={router} />);
  return (to: string | number) =>
    act(async () => {
      await (typeof to === "number"
        ? router.navigate(to)
        : router.navigate(to));
    });
}

const formIsOpen = () => screen.queryByRole("dialog") !== null;
const formCloses = () => waitFor(() => expect(formIsOpen()).toBe(false));

afterEach(cleanup);

describe("a drawer a page opens as it appears", () => {
  it.each([
    ["any page", () => <OpensInAnEffect />],
    ["the Host on LAN form", hostRoom],
    ["the Host a battle form", () => hostBattle()],
    ["the form a room link opens", joinRoom],
  ])("stays open: %s", async (_name, page) => {
    const go = appWith(page());
    await go("/battles");
    expect(formIsOpen()).toBe(true);
    expect(screen.getByText("the form")).toBeTruthy();
  });

  it("closes when the player goes to another page", async () => {
    const go = appWith(hostRoom());
    await go("/battles");
    await go("/battle");
    expect(screen.getByText("Battle room")).toBeTruthy();
    await formCloses();
  });

  it.each([
    ["the Host on LAN form", hostRoom],
    ["the Host a battle form", () => hostBattle()],
    ["the form a room link opens", joinRoom],
  ])("is not opened again by going back: %s", async (_name, page) => {
    const go = appWith(page());
    await go("/battles");
    await go("/battle");
    await formCloses();
    await go(-1);
    expect(screen.queryByText("Battle room")).toBeNull();
    expect(formIsOpen()).toBe(false);
    // Sent there anew, it opens again.
    await go("/");
    await go("/battles");
    expect(formIsOpen()).toBe(true);
  });

  it("stays shut while hosting is off, as the button is", async () => {
    const go = appWith(hostBattle(true));
    await go("/battles");
    expect(formIsOpen()).toBe(false);
  });
});
