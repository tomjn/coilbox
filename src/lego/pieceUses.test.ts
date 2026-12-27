import { describe, expect, it } from "vitest";

import type { LegoPiece, LegoProject } from "./model";
import { cobPieceNames, pieceUses } from "./pieceUses";
import { boxesMesh, geometryOf, meshPiece, unitOf } from "./splitFixtures";

const RAW = geometryOf([boxesMesh("m", [{ at: [0, 0, 0], half: 1 }])]);

function uses(
  piece: Partial<LegoPiece> = {},
  project: Partial<LegoProject> = {},
) {
  const unit = unitOf([meshPiece(RAW, "gun", "m", piece)]);
  return pieceUses({ ...unit, ...project }, "gun");
}

/** A compiled script that names these pieces and does nothing. */
function cob(names: string[]): number[] {
  const list = 11 * 4;
  const words = Array<number>(11 + names.length).fill(0);
  words[2] = names.length;
  words[8] = list;
  const text: number[] = [];
  names.forEach((name, n) => {
    words[11 + n] = list + names.length * 4 + text.length;
    text.push(...[...name].map((letter) => letter.charCodeAt(0)), 0);
  });
  return [...new Uint8Array(new Uint32Array(words).buffer), ...text];
}

const poses: LegoProject["poses"] = [
  { id: "p", name: "Crouch", pieces: { gun: { turn: [1, 0, 0] } } },
];

describe("what uses a piece", () => {
  it("is nothing on a plain piece", () => {
    expect(uses()).toEqual([]);
    expect(uses({}, { script: 'local hull = piece("hull")' })).toEqual([]);
  });

  it("names the pose, and the action that has it", () => {
    expect(uses({}, { poses })).toEqual(["pose Crouch"]);
    const action = { id: "x", name: "Sit", trigger: "Create", loop: false };
    expect(
      uses(
        {},
        {
          poses,
          actions: [{ ...action, keys: [{ pose: "p", seconds: 1 }] }],
        },
      ),
    ).toEqual(["pose Crouch", "action Sit"]);
    expect(
      uses(
        {},
        {
          actions: [
            {
              ...action,
              keys: [],
              tracks: [
                {
                  piece: "gun",
                  kind: "turn",
                  axis: 1,
                  keys: [{ frame: 0, value: 1 }],
                },
              ],
            },
          ],
        },
      ),
    ).toEqual(["action Sit"]);
  });

  it("names a role, a weapon and what else is set on it", () => {
    expect(
      uses({
        role: "turret",
        weapon: { arc: 90 },
        collision: { hit: false },
        bone: "hips",
      }),
    ).toEqual(["role Turret", "a weapon", "a collision shape", "the skeleton"]);
  });

  it("finds it in a script, and in one of a loadout not on screen", () => {
    const script = 'local g = piece("gun")';
    expect(uses({}, { script })).toEqual(["the script"]);
    expect(
      uses(
        {},
        {
          activeLoadout: "one",
          loadouts: [
            { id: "one", name: "One" },
            { id: "two", name: "Two", content: { pieces: [], script } },
          ],
        },
      ),
    ).toEqual(["the script"]);
  });

  it("finds it in a compiled script nobody has taken over", () => {
    const compiledScript = { member: "a.cob", bytes: cob(["base", "Gun"]) };
    expect(cobPieceNames(compiledScript.bytes)).toEqual(["base", "Gun"]);
    expect(cobPieceNames(compiledScript.bytes.slice(0, 20))).toEqual([]);
    expect(uses({}, { compiledScript })).toEqual(["the script"]);
    expect(uses({}, { compiledScript, script: "" })).toEqual([]);
  });
});
