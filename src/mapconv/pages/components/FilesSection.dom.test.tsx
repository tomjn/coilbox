// @vitest-environment happy-dom
/**
 * The Files section (issue #6096): what a map's package will hold, what it is
 * missing, and adding and removing files.
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PackageFile, PackageList } from "../../bindings";
import { FilesSection } from "./FilesSection";

const m = vi.hoisted(() => ({
  list: vi.fn(),
  add: vi.fn(),
  remove: vi.fn(),
  handler: vi.fn(),
  open: vi.fn(),
  reveal: vi.fn(),
  changed: vi.fn(),
}));

vi.mock("../../bindings", () => ({
  mcPackageList: m.list,
  mcPackageAdd: m.add,
  mcPackageRemove: m.remove,
  mcWriteGadgetHandler: m.handler,
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: m.open }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: m.reveal }));

const file = (path: string, size: number, removable = true): PackageFile => ({
  path,
  size,
  removable,
  disk: `/map/${path}`,
});

const LIST: PackageList = {
  files: [
    file("mapinfo.lua", 100, false),
    file("maps/m.smf", 2048, false),
    file("mapconfig/a.lua", 10),
    file("mapconfig/featureplacer/set.lua", 20),
    file("bitmaps/tex.png", 30),
  ],
  missing: [],
  compiled: true,
};

function show(props: Partial<Parameters<typeof FilesSection>[0]> = {}) {
  return render(
    <FilesSection
      outDir="/map/maps"
      outSuffix="m"
      version={0}
      keep={[]}
      busy={false}
      onChanged={m.changed}
      {...props}
    />,
  );
}

const button = (name: RegExp | string) =>
  screen.getByRole("button", { name }) as HTMLButtonElement;

beforeEach(() => {
  m.list.mockResolvedValue(LIST);
  m.reveal.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("the list", () => {
  it("shows the files as a tree with folder sizes and the total", async () => {
    show();
    await screen.findByText("Total 2.2 KB");
    expect(m.list).toHaveBeenCalledWith({
      outDir: "/map/maps",
      outSuffix: "m",
    });
    const folder = screen.getByText("mapconfig").closest("summary");
    expect(folder?.textContent).toContain("30 B");
    const inner = screen.getByText("featureplacer").closest("details");
    expect(inner?.textContent).toContain("set.lua");
    expect(screen.queryByText(/not there yet/)).toBeNull();
  });

  it("puts missing files first", async () => {
    m.list.mockResolvedValue({ ...LIST, missing: ["maps/sky.dds"] });
    show();
    const problem = await screen.findByRole("alert");
    expect(problem.textContent).toContain("maps/sky.dds");
    const total = screen.getByText("Total 2.2 KB");
    expect(
      problem.compareDocumentPosition(total) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("says the compiled map is not there before a compile", async () => {
    m.list.mockResolvedValue({ ...LIST, compiled: false });
    show();
    await screen.findByText("The compiled map is not there yet.");
  });

  it("reads the list again when the version moves", async () => {
    const view = show();
    await screen.findByText("Total 2.2 KB");
    view.rerender(
      <FilesSection
        outDir="/map/maps"
        outSuffix="m"
        version={1}
        keep={[]}
        busy={false}
        onChanged={m.changed}
      />,
    );
    await waitFor(() => expect(m.list).toHaveBeenCalledTimes(2));
  });

  it("offers Remove only for added folders, never for a source image", async () => {
    show({ keep: ["/map/bitmaps/tex.png"] });
    await screen.findByText("Total 2.2 KB");
    expect(button("Remove a.lua")).toBeTruthy();
    for (const name of ["mapinfo.lua", "m.smf", "tex.png"])
      expect(
        screen.queryByRole("button", { name: `Remove ${name}` }),
      ).toBeNull();
    fireEvent.click(button("Show tex.png in folder"));
    expect(m.reveal).toHaveBeenCalledWith("/map/bitmaps/tex.png");
  });

  it("removes a file after the prompt", async () => {
    m.remove.mockResolvedValue({ removed: true });
    show();
    await screen.findByText("Total 2.2 KB");
    fireEvent.click(button("Remove a.lua"));
    expect(m.remove).not.toHaveBeenCalled();
    fireEvent.click(button("Delete"));
    await waitFor(() => expect(m.changed).toHaveBeenCalled());
    expect(m.remove).toHaveBeenCalledWith({
      outDir: "/map/maps",
      path: "mapconfig/a.lua",
    });
  });
});

describe("adding files", () => {
  async function pick(folder: string) {
    show();
    await screen.findByText("Total 2.2 KB");
    fireEvent.click(button("Add files"));
    fireEvent.click(await screen.findByRole("button", { name: folder }));
  }

  it("copies the picked files into the chosen folder", async () => {
    m.open.mockResolvedValue(["/elsewhere/b.lua"]);
    m.add.mockResolvedValue({
      added: ["mapconfig/b.lua"],
      existing: [],
      needsHandlers: true,
    });
    await pick("mapconfig");
    await waitFor(() => expect(m.changed).toHaveBeenCalled());
    expect(m.add).toHaveBeenCalledWith({
      outDir: "/map/maps",
      folder: "mapconfig",
      sources: ["/elsewhere/b.lua"],
      replace: false,
    });
    // The loader is only offered for files put with the gadgets.
    expect(screen.queryByRole("button", { name: "Write loader" })).toBeNull();
  });

  it("asks before replacing a file of the same name", async () => {
    m.open.mockResolvedValue(["/elsewhere/a.lua"]);
    m.add.mockResolvedValueOnce({
      added: [],
      existing: ["mapconfig/a.lua"],
      needsHandlers: false,
    });
    await pick("mapconfig");
    await screen.findByText("Replace mapconfig/a.lua?");
    expect(m.changed).not.toHaveBeenCalled();
    m.add.mockResolvedValueOnce({
      added: ["mapconfig/a.lua"],
      existing: ["mapconfig/a.lua"],
      needsHandlers: false,
    });
    fireEvent.click(button("Replace"));
    await waitFor(() => expect(m.changed).toHaveBeenCalled());
    expect(m.add).toHaveBeenLastCalledWith({
      outDir: "/map/maps",
      folder: "mapconfig",
      sources: ["/elsewhere/a.lua"],
      replace: true,
    });
  });

  it("offers the gadget loader for a gadget that would not run", async () => {
    m.open.mockResolvedValue(["/elsewhere/rain.lua"]);
    m.add.mockResolvedValue({
      added: ["LuaGaia/Gadgets/rain.lua"],
      existing: [],
      needsHandlers: true,
    });
    m.handler.mockResolvedValue({ written: [], removed: [], kept: null });
    await pick("LuaGaia/Gadgets");
    fireEvent.click(
      await screen.findByRole("button", { name: "Write loader" }),
    );
    await waitFor(() => expect(m.changed).toHaveBeenCalledTimes(2));
    expect(m.handler).toHaveBeenCalledWith({ outDir: "/map/maps" });
    expect(screen.queryByRole("button", { name: "Write loader" })).toBeNull();
  });

  it("says why a file could not be added", async () => {
    m.open.mockResolvedValue(["/elsewhere/.x"]);
    m.add.mockRejectedValue(new Error(".x is left out of packages"));
    await pick("sounds");
    await screen.findByText(".x is left out of packages");
  });
});
