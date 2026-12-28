// @vitest-environment happy-dom

/**
 * Which ports a hosting form asks for and gives back (issue #6765). Who else
 * wants a port is the Rust side's to know and is tested in `leases.rs`, so the
 * stand-in here only keeps the form's ports and what hosting made of them.
 */

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Port = { port: number; transport: "tcp" | "udp" };

const router = vi.hoisted(() => ({
  /** What the form has open, as "udp:8452". */
  open: [] as string[],
  /** What the room has open. */
  room: [] as string[],
  directOpenPorts: vi.fn(),
  directClosePorts: vi.fn(),
  directHandOverPorts: vi.fn(),
  directFormHosting: vi.fn(async () => ({})),
}));
vi.mock("./reachability", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./reachability")>()),
  directOpenPorts: router.directOpenPorts,
  directClosePorts: router.directClosePorts,
  directHandOverPorts: router.directHandOverPorts,
  directFormHosting: router.directFormHosting,
}));

import { givePortsBack } from "./portLoan";
import { roomPorts } from "./reachability";
import { usePortsUntilHosted } from "./usePortsUntilHosted";
import { type PortSpec, useReachablePorts } from "./useReachablePorts";

const ROOM = ["tcp:8200", "udp:8452"];
const FORM = "a form";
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
  router.room = [];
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
  router.directHandOverPorts.mockReset();
  router.directHandOverPorts.mockImplementation(async () => {
    router.room = router.open;
    router.open = [];
    return {};
  });
});
afterEach(async () => {
  cleanup();
  await givePortsBack(FORM);
  vi.useRealTimers();
});

const mount = (ports: PortSpec[] | null) =>
  renderHook((p: PortSpec[] | null) => useReachablePorts(FORM, p), {
    initialProps: ports,
  });

describe("useReachablePorts", () => {
  it("only ever closes the form's own ports", async () => {
    mount(null);
    await settle();
    expect(router.directClosePorts.mock.calls).toEqual([
      [{ owner: { form: FORM } }],
    ]);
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

  it("passes on a refusal, and asks again once the port changes", async () => {
    router.directOpenPorts.mockImplementationOnce(async () => ({
      reachability: { method: null, ports: [], wanted: [], problem: "no" },
    }));
    const hook = mount(game(8452));
    await settle();
    expect(hook.result.current.report?.problem).toBe("no");
    hook.rerender(game(8500));
    await settle();
    expect(router.open).toEqual(["udp:8500"]);
  });

  it("says so when the command itself fails", async () => {
    router.directOpenPorts.mockRejectedValueOnce(new Error("no answer"));
    const hook = mount(game(8452));
    await settle();
    expect(hook.result.current.error).toContain("no answer");
    expect(hook.result.current.busy).toBe(false);
  });
});

describe("a form that holds ports until it has hosted", () => {
  const form = (ports: PortSpec[]) =>
    renderHook(() => {
      const { form, holdingPorts } = usePortsUntilHosted("room");
      useReachablePorts(form, ports);
      return holdingPorts;
    });

  it("gives them back when it is closed", async () => {
    const hook = form(roomPorts(8200, 8452));
    await settle();
    expect(router.open).toEqual(ROOM);
    hook.unmount();
    await settle();
    expect(router.open).toEqual([]);
  });

  it("hands them to the room once it has hosted", async () => {
    const hook = form(roomPorts(8200, 8452));
    await settle();
    await act(() => hook.result.current(async () => "key"));
    hook.unmount();
    await settle();
    expect(router.directHandOverPorts).toHaveBeenCalledWith({
      form: expect.any(String),
      to: "room",
      previous: "close",
    });
    expect(router.room).toEqual(ROOM);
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

  // The battle has been told about the port by then.
  it("leaves the ports alone while it is hosting", async () => {
    let finish = () => {};
    const hook = renderHook(
      (ports: PortSpec[] | null) => {
        const { form, holdingPorts } = usePortsUntilHosted("battle");
        useReachablePorts(form, ports);
        return holdingPorts;
      },
      { initialProps: game(8452) as PortSpec[] | null },
    );
    await settle();
    const hosting = hook.result.current(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    hook.rerender(game(8500));
    await settle();
    hook.rerender(null);
    await settle();
    expect(router.directOpenPorts).toHaveBeenCalledTimes(1);
    expect(router.directClosePorts).not.toHaveBeenCalled();
    finish();
    await act(() => hosting);
    await settle();
    expect(router.room).toEqual(["udp:8452"]);
    hook.unmount();
    await settle();
    expect(router.open).toEqual([]);
  });

  it("tells the Rust side while it is hosting, and when it gave up", async () => {
    const hook = form(roomPorts(8200, 8452));
    await settle();
    router.directFormHosting.mockClear();
    await hook.result
      .current(async () => {
        throw new Error("no");
      })
      .catch(() => {});
    expect(router.directFormHosting.mock.calls).toEqual([
      [{ form: expect.any(String), to: "room" }],
      [{ form: expect.any(String), to: null }],
    ]);
  });

  it("asks for each form's ports under its own id", async () => {
    form(game(8452));
    form(game(8500));
    await settle();
    const ids = router.directOpenPorts.mock.calls.map(([a]) => a.form);
    expect(new Set(ids).size).toBe(2);
  });

  // Landing in the battle room closes the form before the start has answered.
  it.each([
    ["hands over", "works", ROOM],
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
      expect(router.open).toEqual([]);
      expect(router.room).toEqual(open);
    },
  );
});
