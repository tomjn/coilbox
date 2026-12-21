import { useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useUnitsyncMinimap } from "../../../content/config";
import { useReduceMotion } from "../../../general/display";
import { MapOutline } from "../../../hub/assets/MapPicture";
import type { MissingMapPicture } from "../../../hub/assets/placeholder";
import { playableMediaUrl } from "../../../lib/mediaStream";
import { usePreferredTarget } from "../../../play/config";
import type { CampaignArt } from "../../art";
import type { MediaPlayback } from "../../model";
import { CampaignArtImage } from "./CampaignArtImage";
import { DECORATIVE_DEFAULTS, resolvePlayback } from "./MediaPlayer";

/** What is selected, as the backdrop draws it. */
export interface BackdropPicture {
  /** The campaign's or scenario's id, so that a change of selection fades. */
  key: string;
  /** Undefined while it is being read, or when `missingMap` is drawn. */
  art: CampaignArt | undefined;
  /** The map to draw when nothing has a picture of it. */
  missingMap?: MissingMapPicture;
  playback?: MediaPlayback;
  /** `art` did not load. */
  onError?: () => void;
}

/** How long a new picture takes to fade in over the last one. */
const FADE_MS = 500;

/** One picture the stage has shown, or a blank while the next is being read. */
interface Layer
  extends Pick<BackdropPicture, "art" | "missingMap" | "playback"> {
  id: number;
  key: string;
}

/**
 * The selection's picture, filling the page, with the shading that keeps the
 * page's text legible over it. Each new picture fades in over the last one,
 * which stays until the new one has loaded and finished fading. With reduced
 * motion on it swaps as soon as it has loaded.
 */
export function StageBackdrop({ picture }: { picture: BackdropPicture }) {
  const { art, missingMap, playback } = picture;
  const reduceMotion = useReduceMotion();
  const [layers, setLayers] = useState<Layer[]>([]);

  const drawn = art?.url ?? (missingMap ? JSON.stringify(missingMap) : "");
  const key = `${picture.key}\n${drawn}`;
  const top = layers[layers.length - 1];
  if (top?.key !== key) {
    const next = { id: (top?.id ?? 0) + 1, key, art, missingMap, playback };
    // A drawing has nothing to load, so with no fade it replaces at once.
    setLayers(missingMap && reduceMotion ? [next] : [...layers, next]);
  }

  return (
    <div className="absolute inset-0 bg-background">
      {layers.map((layer) => (
        <BackdropLayer
          key={layer.id}
          layer={layer}
          reduceMotion={reduceMotion}
          current={layer === top}
          onError={layer === top ? picture.onError : undefined}
          onShown={() =>
            setLayers((all) => all.filter((l) => l.id >= layer.id))
          }
        />
      ))}
      {/* Raw sRGB alphas rather than `bg-background/78`, as `cardShell.ts` has
          it, because the text has to stay legible over white art. */}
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
  current,
  onError,
  onShown,
}: {
  layer: Layer;
  reduceMotion: boolean;
  current: boolean;
  onError: (() => void) | undefined;
  /** The layer covers everything under it. */
  onShown: () => void;
}) {
  const { t } = useLingui();
  const { art, missingMap } = layer;
  const [ready, setReady] = useState(!art);
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const playback = resolvePlayback(layer.playback, DECORATIVE_DEFAULTS);
  const show = () => {
    setReady(true);
    if (reduceMotion) onShown();
  };

  // Clear the layers below once this one is showing. The animation's end is not
  // waited for, because a window nobody can see runs none.
  const shown = useRef(onShown);
  shown.current = onShown;
  useEffect(() => {
    if (!ready || reduceMotion) return;
    const id = setTimeout(() => shown.current(), FADE_MS);
    return () => clearTimeout(id);
  }, [ready, reduceMotion]);

  // React does not reliably set `muted` on a first mount, and a browser refuses
  // to start a video that has sound.
  const autoplay = playback.autoplay && !reduceMotion;
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    el.muted = true;
    if (autoplay) void el.play().catch(() => {});
    else el.pause();
  }, [autoplay]);

  const togglePlay = () => {
    const el = video.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => {});
    else el.pause();
  };

  return (
    <>
      <div
        aria-hidden
        data-testid="stage-backdrop"
        onAnimationEnd={(e) => {
          if (e.target === e.currentTarget) onShown();
        }}
        className={cn(
          "absolute inset-0 overflow-hidden",
          !ready && "opacity-0",
          ready && !reduceMotion && "animate-[fadein_500ms_ease-out]",
        )}
      >
        {missingMap ? (
          // Opaque, because the outline is faint and the last picture is under.
          <div className="flex size-full items-center justify-center bg-background">
            <MapOutline picture={missingMap} className="size-3/5" />
          </div>
        ) : !art ? (
          <div className="size-full animate-pulse bg-muted motion-reduce:animate-none" />
        ) : art.video ? (
          <video
            ref={video}
            src={playableMediaUrl(art.url)}
            muted
            loop={playback.loop}
            playsInline
            preload="auto"
            onLoadedData={show}
            onError={onError}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            className="size-full object-cover"
          />
        ) : (
          <>
            <CampaignArtImage
              art={art}
              onLoad={show}
              onError={onError}
              largeStripes
            />
            {art.from === "map" && <SharpMap art={art} />}
          </>
        )}
      </div>
      {art?.video && current && ready && (
        <Button
          size="icon"
          variant="ghost"
          // Above the page's content, which covers the backdrop.
          className="absolute right-4 top-4 z-20 bg-black/55 text-white hover:bg-black/75 hover:text-white"
          onClick={togglePlay}
          aria-label={
            playing ? t`Pause backdrop video` : t`Play backdrop video`
          }
        >
          {playing ? <Pause /> : <Play />}
        </Button>
      )}
    </>
  );
}

/**
 * The full size map picture, drawn over the 128px one the lists share, which is
 * too soft to fill a page.
 */
export function SharpMap({ art }: { art: CampaignArt }) {
  const { target } = usePreferredTarget();
  const { url } = useUnitsyncMinimap(
    target?.enginePath,
    target?.dataDir,
    art.mapName,
  );
  return url ? <CampaignArtImage art={{ ...art, url }} /> : null;
}
