// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import type { LegoImported, LegoProject } from "../../model";
import type { LoadedPack } from "../../pack";
import { SaveModelPopover } from "./SaveModelPopover";

afterEach(cleanup);

function open(imported: LegoImported) {
  render(
    <SaveModelPopover
      project={{ unitName: "tank" } as LegoProject}
      imported={imported}
      pack={{} as LoadedPack}
      raw={null}
    />,
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <TooltipProvider>{children}</TooltipProvider>
      ),
    },
  );
  fireEvent.click(screen.getByRole("button", { name: "Save model" }));
}

const ARCHIVE = /opened from inside a packed archive/;
const FORMAT = /imported from another format/;

function game(archive: string) {
  return { name: "Example", archive, member: "objects3d/tank.3do" };
}

describe("SaveModelPopover", () => {
  it.each([
    ["a file on disk", { source: "/home/user/tank.glb" }],
    [
      "a loose .sdd",
      {
        source: "/games/Example.sdd/objects3d/tank.3do",
        game: game("Example.sdd"),
      },
    ],
  ])("says the format is why, for %s", (_, imported) => {
    open(imported);
    expect(screen.getByText(FORMAT)).toBeTruthy();
    expect(screen.queryByText(ARCHIVE)).toBeNull();
  });

  it("says the archive is why, for a model out of a packed archive", () => {
    open({
      source: "Example.sdz/objects3d/tank.s3o",
      game: game("Example.sdz"),
    });
    expect(screen.getByText(ARCHIVE)).toBeTruthy();
    expect(screen.queryByText(FORMAT)).toBeNull();
  });

  it("gives no reason when there is a file to save over", () => {
    open({ source: "/home/user/tank.s3o" });
    expect(
      screen.getByRole("button", { name: "Save over tank.s3o" }),
    ).toBeTruthy();
    expect(screen.queryByText(ARCHIVE)).toBeNull();
    expect(screen.queryByText(FORMAT)).toBeNull();
  });
});
