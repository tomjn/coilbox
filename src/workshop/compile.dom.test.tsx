// @vitest-environment happy-dom
/**
 * When `useCompiledProject` compiles again (issue #6785). A restricted export
 * changes the edits and keeps the project's id and `updatedAt`.
 */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ModProject } from "./project";

const { compile } = vi.hoisted(() => ({
  compile: vi.fn(
    (_args: { project: unknown }): Promise<unknown> => new Promise(() => {}),
  ),
}));
vi.mock("@picoframe/plugin-sdk", async () => ({
  ...(await vi.importActual<typeof import("@picoframe/plugin-sdk")>(
    "@picoframe/plugin-sdk",
  )),
  defineCommand: () => compile,
}));

const { useCompiledProject } = await import("./compile");

function project(overrides: Record<string, Record<string, unknown>>) {
  return {
    id: "p1",
    name: "Faster commanders",
    gameName: "Balanced Annihilation V15.9.8",
    edits: { overrides, clones: {}, menus: {}, text: {}, disabled: [] },
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
  } as ModProject;
}

let state: ReturnType<typeof useCompiledProject>;
function Probe({ project, scope }: { project: ModProject; scope?: string }) {
  state = useCompiledProject(project, true, scope);
  return null;
}

afterEach(() => {
  cleanup();
  compile.mockClear();
});

it("compiles again when the scope changes and nothing else says so", () => {
  const whole = project({ armcom: { health: 1 }, armpw: { health: 2 } });
  const part = project({ armpw: { health: 2 } });
  const { rerender } = render(<Probe project={whole} />);
  rerender(<Probe project={part} scope="bots" />);
  expect(compile).toHaveBeenCalledTimes(2);
  expect(compile.mock.calls[1][0].project).toBe(part);
});

it("does not compile again for a fresh object with the same scope", () => {
  const { rerender } = render(<Probe project={project({})} scope="bots" />);
  rerender(<Probe project={project({})} scope="bots" />);
  expect(compile).toHaveBeenCalledTimes(1);
});

it("keeps a late result of the earlier scope out", async () => {
  const finish: ((value: unknown) => void)[] = [];
  compile.mockImplementation(() => new Promise((r) => finish.push(r)));
  const { rerender } = render(<Probe project={project({})} />);
  rerender(<Probe project={project({})} scope="bots" />);
  await act(async () => finish[1]("bots"));
  await act(async () => finish[0]("whole"));
  expect(state.compiled).toBe("bots");
});
