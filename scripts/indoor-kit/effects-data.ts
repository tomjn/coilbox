/**
 * Writes `data/effects.json` for `effects.html`: the text of the gadget's own shader, and the
 * pieces that have an effect, built from the parts of the indoor library.
 *
 *   bun scripts/indoor-kit/effects-data.ts
 */

import { readFileSync, writeFileSync } from "node:fs";
import { INDOOR_PIECES } from "../../src/lego/indoorPieces";
import { meshOf, partsById } from "../indoor-library/pieces";

const GADGET =
  "../../lua/room-effects/luagaia/gadgets/coilbox_room_effects.lua";
const lua = readFileSync(new URL(GADGET, import.meta.url), "utf8");

/** A text in double brackets of the gadget. */
function textOf(name: string): string {
  const found = lua.match(
    new RegExp(`local ${name} = \\[\\[\\n([\\s\\S]*?)\\]\\]`),
  );
  if (!found) throw new Error(`the gadget has no text ${name}`);
  return found[1];
}

/** How much of the field of each door its bar hides. */
const footOf = (piece: string) =>
  Number(
    lua.match(
      new RegExp(`cbi_${piece.replaceAll("-", "_")} = .*foot = (\\d+)`),
    )?.[1] ?? 0,
  );

const parts = partsById();
const pieces = Object.fromEntries(
  INDOOR_PIECES.filter(
    ({ name, effects }) => effects || /^door-.*(frame|leaf|lamp)/.test(name),
  ).map((piece) => {
    // From the origin of the piece, as the kit places them.
    const { vertices, indices } = meshOf(
      { ...piece, along: 0, forward: 0 },
      parts,
    );
    const v = Array.from(vertices);
    // The kit counts from the foot of the sheet, and the model from the top.
    for (let k = 7; k < v.length; k += 8) v[k] = 1 - v[k];
    const effects = (piece.effects ?? []).map((effect) => ({
      ...effect,
      foot: footOf(piece.name),
    }));
    return [piece.name, { v, i: Array.from(indices), effects }];
  }),
);
writeFileSync(
  new URL("data/effects.json", import.meta.url),
  JSON.stringify({
    vertex: textOf("VERTEX"),
    fragment: textOf("FRAGMENT"),
    pieces,
  }),
);
