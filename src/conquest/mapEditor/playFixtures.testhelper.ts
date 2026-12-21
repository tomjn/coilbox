import type { ResolvedManifest } from "../handmade/manifest";
import { mapSize, startingManifest } from "./newMap";

const STARMAP = startingManifest({
  id: "deep",
  name: "Deep",
  game: "TG",
  kind: "space",
  size: mapSize("space"),
});

/**
 * A starmap of five stars, named Star 1 to Star 5 with ids `loc-1` to `loc-5`.
 * The player owns the first as its capital. Star 1 and Star 3 carry a blurb, Star
 * 2 a battle and Star 3 a scenario, which no edit of the play setup may lose.
 */
export function fiveStars(): ResolvedManifest {
  const star = (n: number) => ({
    id: `loc-${n}`,
    name: `Star ${n}`,
    pos: [n * 10, n * 10] as [number, number],
  });
  const [first] = STARMAP.locations;
  return {
    ...STARMAP,
    locations: [
      { ...first, ...star(1), blurb: "Home." },
      { ...star(2), battle: { mapName: "Tumult" } },
      { ...star(3), scenario: "siege.json", blurb: "A siege." },
      star(4),
      star(5),
    ],
  };
}
