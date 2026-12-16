import { describe, expect, it } from "vitest";
import {
  findInstalledMap,
  runSteps,
  TestPlayStopped,
  type TestStep,
  type TestStepId,
} from "./testPlay";

function recorder() {
  const ran: TestStepId[] = [];
  const named: TestStepId[] = [];
  const step = (id: TestStepId, over: Partial<TestStep> = {}): TestStep => ({
    id,
    run: async () => {
      ran.push(id);
    },
    ...over,
  });
  return { ran, named, step, onStep: (id: TestStepId) => named.push(id) };
}

describe("runSteps", () => {
  it("runs the steps in order, naming each", async () => {
    const r = recorder();
    const end = await runSteps(
      [r.step("compile"), r.step("write"), r.step("package")],
      r.onStep,
    );
    expect(end).toEqual({ state: "done" });
    expect(r.ran).toEqual(["compile", "write", "package"]);
    expect(r.named).toEqual(["compile", "write", "package"]);
  });

  it("stops at a failure and names the step", async () => {
    const r = recorder();
    const error = new Error("no room");
    const end = await runSteps(
      [
        r.step("write"),
        r.step("package", {
          run: async () => {
            throw error;
          },
        }),
        r.step("install"),
      ],
      r.onStep,
    );
    expect(end).toEqual({ state: "failed", step: "package", error });
    expect(r.ran).toEqual(["write"]);
  });

  it("ends without a failure when the author calls a step off", async () => {
    const r = recorder();
    const end = await runSteps(
      [
        r.step("install", {
          run: async () => {
            throw new TestPlayStopped();
          },
        }),
        r.step("scan"),
      ],
      r.onStep,
    );
    expect(end).toEqual({ state: "stopped" });
    expect(r.ran).toEqual([]);
  });

  it("leaves out a compile that an unchanged map does not need", async () => {
    const r = recorder();
    await runSteps(
      [r.step("compile", { needed: async () => false }), r.step("write")],
      r.onStep,
    );
    expect(r.ran).toEqual(["write"]);
    expect(r.named).toEqual(["write"]);
  });
});

const map = (name: string, path?: string) => ({
  name,
  archives: [{ name, path }],
  info: {},
});

describe("findInstalledMap", () => {
  it("finds the map in the installed file", () => {
    const maps = [
      map("Other 1", "/spring/maps/other.sdz"),
      map("Tumbledown 1", "/spring/maps/m.sdz"),
    ];
    expect(findInstalledMap(maps, "/spring/maps/m.sdz").map?.name).toBe(
      "Tumbledown 1",
    );
  });

  it("takes Windows paths with either slash and any case", () => {
    const maps = [map("T", "C:\\Spring/maps\\M.sdz")];
    expect(findInstalledMap(maps, "c:\\spring\\maps\\m.sdz").map?.name).toBe(
      "T",
    );
  });

  it("says when the engine reads a file of that name from elsewhere", () => {
    const maps = [map("T", "/other/maps/m.sdz")];
    expect(findInstalledMap(maps, "/spring/maps/m.sdz")).toEqual({
      elsewhere: "/other/maps/m.sdz",
    });
  });

  it("finds nothing for a file the engine did not read", () => {
    expect(findInstalledMap([map("T")], "/spring/maps/m.sdz")).toEqual({
      elsewhere: undefined,
    });
  });
});
