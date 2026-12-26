// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { generateRun } from "../../generate";
import type { RogueliteRun } from "../../model";
import { RunEndScreen } from "./RunEndScreen";

afterEach(cleanup);

const run: RogueliteRun = generateRun({
  seed: 777,
  length: "standard",
  difficulty: 3,
  ascension: 1,
  game: { shortname: "ba" },
  factionId: "player",
  side: "ARM",
  skin: "galaxy",
  maps: [
    { name: "Small", size: 64 },
    { name: "Medium", size: 256 },
  ],
  now: "2026-07-18T00:00:00.000Z",
});

function renderEnd(status: "won" | "lost", hull: number, salvage: number) {
  render(
    <MemoryRouter>
      <RunEndScreen
        run={{ ...run, progress: { ...run.progress, status, hull, salvage } }}
        onClear={() => {}}
      />
    </MemoryRouter>,
  );
}

describe("the warpath end screen", () => {
  it("shows hull remaining beside salvage banked", () => {
    renderEnd("won", 63, 240);
    expect(screen.getByText("Hull remaining").nextSibling?.textContent).toBe(
      "63",
    );
    expect(screen.getByText("Salvage banked").nextSibling?.textContent).toBe(
      "240",
    );
  });

  it("shows a won run at full depth when a side trip past the warlord was left", () => {
    const boss = run.nodes.find((n) => n.type === "boss");
    if (!boss) throw new Error("a run has a warlord");
    render(
      <MemoryRouter>
        <RunEndScreen
          run={{
            ...run,
            nodes: [
              ...run.nodes,
              { id: "far", type: "battle", col: boss.col + 3, row: 1 },
            ],
            progress: {
              ...run.progress,
              status: "won",
              visited: run.nodes.map((n) => n.id),
            },
          }}
          onClear={() => {}}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText("Depth reached").nextSibling?.textContent).toBe(
      `${boss.col} / ${boss.col}`,
    );
  });

  it("shows hull remaining after a loss", () => {
    renderEnd("lost", 0, 80);
    expect(screen.getByText("Hull remaining").nextSibling?.textContent).toBe(
      "0",
    );
  });
});
