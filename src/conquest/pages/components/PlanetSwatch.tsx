import { type PlanetId, planetOf, type Rgb } from "../../planets";

const rgb = ([r, g, b]: Rgb) => `rgb(${r}, ${g}, ${b})`;

/**
 * A small round chip for a planet: the left half is its first ground colour and
 * the right half its shallow sea. `random` is a grey chip with a question mark.
 * It is decoration, the option's label is what names it.
 */
export function PlanetSwatch({
  planet,
  large,
}: {
  planet: PlanetId | "random";
  /** A sphere, lit from the upper left, in the planet's ground and sea colours. */
  large?: boolean;
}) {
  if (planet === "random") {
    return (
      <span
        aria-hidden
        className={`inline-flex shrink-0 items-center justify-center rounded-full bg-muted leading-none text-muted-foreground ${large ? "size-10 text-lg" : "size-4 text-[10px]"}`}
      >
        ?
      </span>
    );
  }
  const p = planetOf(planet);
  if (large) {
    // Bands of the first two grounds and the shallow sea, then the light and
    // the shadow over them, so it reads as a ball and not a flat disc.
    const ground = rgb(p.biomes[0].colour);
    const second = rgb((p.biomes[1] ?? p.biomes[0]).colour);
    return (
      <span
        aria-hidden
        className="inline-block size-10 shrink-0 rounded-full"
        style={{
          background: [
            "radial-gradient(circle at 32% 28%, rgb(255 255 255 / 0.4), transparent 42%)",
            "radial-gradient(circle at 72% 78%, rgb(0 0 0 / 0.5), transparent 62%)",
            `linear-gradient(115deg, ${ground} 0 38%, ${second} 38% 58%, ${rgb(p.sea.shallow)} 58%)`,
          ].join(", "),
        }}
      />
    );
  }
  return (
    <span
      aria-hidden
      className="inline-block size-4 shrink-0 rounded-full"
      style={{
        background: `linear-gradient(to right, ${rgb(p.biomes[0].colour)} 50%, ${rgb(p.sea.shallow)} 50%)`,
      }}
    />
  );
}
