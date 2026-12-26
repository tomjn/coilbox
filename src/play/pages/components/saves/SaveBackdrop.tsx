import { cn } from "@picoframe/frame";
import { useEffect, useState } from "react";
import { useReduceMotion } from "../../../../general/display";
import type { SavePicture } from "./useSavePicture";

/** How long the last picture takes to fade out over the new one. */
const FADE_MS = 500;

/**
 * The selected save's map, filling the page. It is drawn twice: blurred and
 * darkened to cover the page, and sharp and tilted at the right. The bundled
 * drawing, for a map with no picture, only covers the page.
 *
 * A new picture is loaded out of sight and replaces the current one as soon as
 * it has loaded, so what shows is always the picture asked for. The last picture
 * then fades out over it, and a timer removes it. Nothing here waits for an
 * animation or a transition to end, because a window nobody can see runs none.
 * With reduced motion on the swap is at once. With no picture yet the page keeps
 * the last one.
 */
export function SaveBackdrop({
  picture,
}: {
  picture: SavePicture | undefined;
}) {
  const reduceMotion = useReduceMotion();
  const [current, setCurrent] = useState<SavePicture>();
  const [leaving, setLeaving] = useState<SavePicture>();

  const incoming =
    picture && picture.url !== current?.url ? picture : undefined;
  const loaded = (next: SavePicture) => {
    setLeaving(reduceMotion ? undefined : current);
    setCurrent(next);
  };

  useEffect(() => {
    if (!leaving) return;
    const id = setTimeout(() => setLeaving(undefined), FADE_MS);
    return () => clearTimeout(id);
  }, [leaving]);

  return (
    <div className="absolute inset-0 bg-background">
      {incoming && (
        <img
          // A new loader for each picture, so a slow one never answers late.
          key={incoming.url}
          src={incoming.url}
          alt=""
          aria-hidden
          data-testid="save-backdrop-loader"
          onLoad={() => loaded(incoming)}
          onError={() => loaded(incoming)}
          className="hidden"
        />
      )}
      {current && <BackdropLayer picture={current} />}
      {/* A new layer for each picture, so each fade starts from opaque. */}
      {leaving && <BackdropLayer key={leaving.url} picture={leaving} leaving />}
      {/* The same shading the Campaigns page has, so the stage's text stays
          legible over a light map. */}
      <div
        className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,hsl(var(--background)/0.88),hsl(var(--background)/0.78)_28rem,hsl(var(--background)/0)_min(60rem,100%))]"
        aria-hidden
      />
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 h-2/5 bg-linear-to-t from-background/90 to-transparent"
        aria-hidden
      />
    </div>
  );
}

/** One picture, opaque. A leaving one sits over the current and fades out. */
function BackdropLayer({
  picture,
  leaving,
}: {
  picture: SavePicture;
  leaving?: boolean;
}) {
  const [faded, setFaded] = useState(false);
  useEffect(() => {
    if (!leaving) return;
    // Two frames, so the opaque start has been drawn before it fades.
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setFaded(true));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [leaving]);
  return (
    <div
      aria-hidden
      data-testid="save-backdrop"
      data-leaving={leaving || undefined}
      className={cn(
        "absolute inset-0 overflow-hidden",
        leaving && "transition-opacity duration-500 ease-out",
        faded && "opacity-0",
      )}
    >
      <img
        src={picture.url}
        alt=""
        className={cn(
          "absolute inset-0 size-full object-cover",
          picture.map && "scale-110 blur-2xl brightness-50",
        )}
      />
      {picture.map && (
        <img
          src={picture.url}
          alt=""
          className="absolute right-[6%] top-[14%] aspect-square h-[56%] rounded-lg object-cover shadow-2xl"
          style={{
            transform: "perspective(1400px) rotateY(-24deg) rotateX(5deg)",
          }}
        />
      )}
    </div>
  );
}
