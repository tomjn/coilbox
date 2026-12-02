import { cn } from "@picoframe/frame";
import type { HubCardRender } from "@/hub/api";
import { assetCdnBase } from "@/hub/assets/tier";
import { hubIconUrl } from "@/hub/gameIcons";
import { useCachedImage } from "../../branding";

/** How many renders one card shows, as the hub's games page does. */
const SHOWN = 3;

// Back left, back right, then the front one last so it draws on top. The same
// places as the hub's games page.
const PLACES = [
  "-bottom-[10%] left-1/2 w-[64%] -translate-x-1/2 transition-transform duration-300 motion-safe:group-hover:-translate-y-1",
  "bottom-[4%] left-[2%] w-[44%] brightness-75",
  "bottom-[4%] right-[2%] w-[44%] brightness-75",
];
const DRAW_ORDER = [1, 2, 0];

/**
 * The renders a card can draw: entries with a URL that resolves on the hub or
 * its asset base, at most three. The hub's list is read unchecked, so anything
 * else is dropped here.
 */
export function cardRenderUrls(
  renders: readonly HubCardRender[] | undefined,
  hubUrl: string | null,
): string[] {
  if (!hubUrl || !Array.isArray(renders)) return [];
  return renders
    .flatMap((r) => {
      const url =
        r && typeof r.url === "string"
          ? hubIconUrl(r.url, hubUrl, assetCdnBase())
          : null;
      return url ? [url] : [];
    })
    .slice(0, SHOWN);
}

function Render({ url, place }: { url: string; place: string }) {
  const src = useCachedImage([url]);
  if (!src) return null;
  return (
    <img
      src={src}
      alt=""
      draggable={false}
      className={cn("absolute aspect-square h-auto object-contain", place)}
    />
  );
}

/**
 * Card art for a game with none of its own: up to three of its unit renders,
 * one in front and two behind, on a soft glow. The hub's games page draws the
 * same card, from the same renders.
 */
export function CardRenders({ urls }: { urls: readonly string[] }) {
  return (
    <div
      aria-hidden
      data-card-renders
      className="absolute inset-0 bg-muted/40 bg-[radial-gradient(ellipse_at_50%_100%,rgb(255_255_255/0.09),transparent_70%)]"
    >
      {DRAW_ORDER.map((i) =>
        urls[i] ? <Render key={i} url={urls[i]} place={PLACES[i]} /> : null,
      )}
    </div>
  );
}
