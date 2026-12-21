import { cn } from "@picoframe/frame";
import { useState } from "react";
import { useReduceMotion } from "../../../../general/display";
import type { SavePicture } from "./useSavePicture";

/** One picture the page has shown. */
interface Layer extends SavePicture {
  id: number;
}

/**
 * The selected save's map, filling the page. It is drawn twice: blurred and
 * darkened to cover the page, and sharp and tilted at the right. The bundled
 * drawing, for a map with no picture, only covers the page.
 *
 * Each new picture fades in over the last one, which stays until the new one has
 * loaded and finished fading. With reduced motion on it swaps as soon as it has
 * loaded. With no picture yet it keeps the last one.
 */
export function SaveBackdrop({
  picture,
}: {
  picture: SavePicture | undefined;
}) {
  const reduceMotion = useReduceMotion();
  const [layers, setLayers] = useState<Layer[]>([]);

  const top = layers[layers.length - 1];
  if (picture && top?.url !== picture.url) {
    setLayers([...layers, { ...picture, id: (top?.id ?? 0) + 1 }]);
  }

  return (
    <div className="absolute inset-0 bg-background">
      {layers.map((layer) => (
        <BackdropLayer
          key={layer.id}
          layer={layer}
          reduceMotion={reduceMotion}
          onShown={() =>
            setLayers((all) => all.filter((l) => l.id >= layer.id))
          }
        />
      ))}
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

function BackdropLayer({
  layer,
  reduceMotion,
  onShown,
}: {
  layer: Layer;
  reduceMotion: boolean;
  /** The layer covers everything under it. */
  onShown: () => void;
}) {
  const [ready, setReady] = useState(false);
  const show = () => {
    setReady(true);
    if (reduceMotion) onShown();
  };
  return (
    <div
      aria-hidden
      data-testid="save-backdrop"
      onAnimationEnd={(e) => {
        if (e.target === e.currentTarget) onShown();
      }}
      className={cn(
        "absolute inset-0 overflow-hidden",
        !ready && "opacity-0",
        ready && !reduceMotion && "animate-[fadein_500ms_ease-out]",
      )}
    >
      <img
        src={layer.url}
        alt=""
        onLoad={show}
        onError={show}
        className={cn(
          "absolute inset-0 size-full object-cover",
          layer.map && "scale-110 blur-2xl brightness-50",
        )}
      />
      {layer.map && (
        <img
          src={layer.url}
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
