// @vitest-environment happy-dom

/**
 * Which ports a hosting form gives back to the router (issue #6765). The app
 * holds one set of open ports at a time, so these run against a stand-in that
 * keeps one set the same way.
 */

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Port = { port: number; transport: "tcp" | "udp" };

const router = vi.hoisted(() => ({
  /** What is open, as "udp:8452". */
  open: [] as string[],
  directOpenPorts: vi.fn(),
  directClosePorts: vi.fn(),
  directPortStatus: vi.fn(),
}));
vi.mock("./reachability", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./reachability")>()),
  directOpenPorts: router.directOpenPorts,
  directClosePorts: router.directClosePorts,
  directPortStatus: router.directPortStatus,
}));

import { givePortsBack } from "./portLoan";
import { roomPorts } from "./reachability";
import { usePortsUntilHosted } from "./usePortsUntilHosted";
import { type PortSpec, useReachablePorts } from "./useReachablePorts";

const ROOM = ["tcp:8200", "udp:8452"];
const game = (port: number): PortSpec[] => [
  { port, transport: "udp", description: "Coilbox game" },
];

const report = () => {
  const ports = router.open.map((p) => {
    const [transport, port] = p.split(":");
    return { transport, port: Number(port), externalPort: Number(port) };
  });
  return { method: "upnp", ports, wanted: ports };
};

/** Past the wait for a port that is still being typed, and any answer. */
const settle = () => act(() => vi.advanceTimersByTimeAsync(1000));

beforeEach(() => {
  vi.useFakeTimers();
  router.open = [];
  router.directOpenPorts.mockReset();
  router.directOpenPorts.mockImplementation(
    async ({ ports }: { ports: Port[] }) => {
      router.open = ports.map((p) => `${p.transport}:${p.port}`).sort();
      return { reachability: report() };
    },
  );
  router.directClosePorts.mockReset();
  router.directClosePorts.mockImplementation(async () => {
    router.open = [];
    return { closed: true };
  });
  router.directPortStatus.mockReset();
  router.directPortStatus.mockImplementation(async () => ({
    reachability: router.open.length > 0 ? report() : null,
  }));
});
afterEach(async () => {
  cleanup();
  await givePortsBack();
  vi.useRealTimers();
});

const mount = (ports: PortSpec[] | null) =>
  renderHook((p: PortSpec[] | null) => useReachablePorts(p), {
    initialProps: ports,
  });

describe("useReachablePorts", () => {
  it("closes nothing when it starts switched off", async () => {
    router.open = ["udp:8452"];
    mount(null);
    await settle();
    expect(router.directClosePorts).not.toHaveBeenCalled();
    expect(router.open).toEqual(["udp:8452"]);
  });

  it("closes the ports it opened once when it is switched off", async () => {
    const hook = mount(game(8452));
    await settle();
    expect(router.open).toEqual(["udp:8452"]);
    hook.rerender(null);
    await settle();
    expect(router.directClosePorts).toHaveBeenCalledTimes(1);
    expect(router.open).toEqual([]);
  });

  it("closes the ports when it is switched off before the router answers", async () => {
    let answer = () => {};
    router.directOpenPorts.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => {
            router.open = ["udp:8452"];
            resolve({ reachability: report() });
          };
        }),
    );
    const hook = mount(game(8452));
    await settle();
    hook.rerender(null);
    await settle();
    answer();
    await settle();
    expect(router.open).toEqual([]);
    expect(hook.result.current.report).toBeNull();
  });

  it("drops the last answer as soon as the port changes", async () => {
    const hook = mount(game(8452));
    await settle();
    expect(hook.result.current.report?.ports[0].port).toBe(8452);
    hook.rerender(game(8500));
    expect(hook.result.current.report).toBeNull();
    await settle();
    expect(hook.result.current.report?.ports[0].port).toBe(8500);
    expect(router.open).toEqual(["udp:8500"]);
  });

  it("keeps a running room's ports open beside its own", async () => {
    router.open = ROOM;
    const hook = mount(game(8500));
    await settle();
    expect(router.open).toEqual([...ROOM, "udp:8500"]);
    // The form asked about one port, so it is told about one.
    expect(hook.result.current.report?.ports.map((p) => p.port)).toEqual([
      8500,
    ]);
    hook.rerender(null);
    await settle();
    expect(router.open).toEqual(ROOM);
  });
});

describe("a form that holds ports until it has hosted", () => {
  const form = (ports: PortSpec[]) =>
    renderHook(() => {
      useReachablePorts(ports);
      return usePortsUntilHosted();
    });

  it("gives them back when it is closed", async () => {
    const hook = form(roomPorts(8200, 8452));
    await settle();
    expect(router.open).toEqual(ROOM);
    hook.unmount();
    await settle();
    expect(router.open).toEqual([]);
  });

  it("leaves another battle's port open when it is closed", async () => {
    router.open = ["udp:8452"];
    const hook = form(roomPorts(8200, 8452));
    await settle();
    hook.unmount();
    await settle();
    expect(router.open).toEqual(["udp:8452"]);
  });

  it("keeps them once it has hosted", async () => {
    const hook = form(roomPorts(8200, 8452));
    await settle();
    await act(() => hook.result.current(async () => "key"));
    hook.unmount();
    await settle();
    expect(router.open).toEqual(ROOM);
  });

  it("gives them back when it is closed after hosting failed", async () => {
    const hook = form(roomPorts(8200, 8452));
    await settle();
    await expect(
      hook.result.current(async () => {
        throw new Error("no");
      }),
    ).rejects.toThrow("no");
    expect(router.open).toEqual(ROOM);
    hook.unmount();
    await settle();
    expect(router.open).toEqual([]);
  });

  // Landing in the battle room closes the form before the start has answered.
  it.each([
    ["keeps", "works", ROOM],
    ["gives back", "fails", []],
  ])(
    "%s them when it closes first and hosting then %s",
    async (_, end, open) => {
      const hook = form(roomPorts(8200, 8452));
      await settle();
      let finish = () => {};
      const hosting = hook.result
        .current(
          () =>
            new Promise<void>((resolve, reject) => {
              finish = () =>
                end === "works" ? resolve() : reject(new Error());
            }),
        )
        .catch(() => {});
      hook.unmount();
      await settle();
      expect(router.open).toEqual(ROOM);
      finish();
      await hosting;
      await settle();
      expect(router.open).toEqual(open);
    },
  );
});
