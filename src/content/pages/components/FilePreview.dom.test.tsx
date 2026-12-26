// @vitest-environment happy-dom
/** Issue #6839: a file that could not be read was drawn as an empty binary one. */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ArchiveFileResult } from "../../bindings";

vi.mock("./ArchiveModelPreview", () => ({ ArchiveModelPreview: () => null }));

import { FilePreview } from "./FilePreview";

afterEach(cleanup);

const show = (over: Partial<ArchiveFileResult>) =>
  render(
    <FilePreview
      path="units/gone.dat"
      result={{
        kind: "binary",
        size: 0,
        truncated: false,
        errors: [],
        ...over,
      }}
      loading={false}
      onDownload={async () => true}
      archive="game.sdd"
    />,
  );

describe("FilePreview", () => {
  it("says a file could not be read, and why", () => {
    show({
      failure: "could not read member units/gone.dat",
      errors: ["an old archive", "could not read member units/gone.dat"],
    });
    expect(screen.getByText("Could not read this file.")).toBeTruthy();
    expect(
      screen.getByText("could not read member units/gone.dat"),
    ).toBeTruthy();
    expect(screen.queryByText(/an old archive/)).toBeNull();
    expect(screen.queryByText(/No preview for this file type/)).toBeNull();
  });

  it("does not call an empty file unreadable for what the engine said about others", () => {
    show({ errors: ["an old archive"] });
    expect(screen.getByText(/No preview for this file type/)).toBeTruthy();
    expect(screen.queryByText("Could not read this file.")).toBeNull();
  });
});
