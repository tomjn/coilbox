import { useLingui } from "@lingui/react/macro";
import { Map as MapIcon } from "lucide-react";
import { useCallback, useState } from "react";
import { Link } from "react-router";
import { GameIcon } from "@/components/GameIcon";
import {
  useScanTargetSelection,
  useUnitsyncThumbnails,
} from "@/content/config";
import { MapThumb } from "@/content/pages/components/MapThumb";
import EndGameButton from "./EndGameButton";
import { useShownGame } from "./useShownGame";

/** Both squares, in pixels. The height of the X beside them. */
const SQUARE = 24;

const BODY = "flex min-w-0 items-center gap-1.5 rounded-md pr-1.5";

/**
 * topbar.right slot: the battle the player is in, or the game coilbox launched,
 * on every page (issue #6210). The game's icon, the map and one line of text,
 * which take the player back to the battle room or to the screen that launched
 * it, then the X while a game is starting or running.
 */
export default function GameIndicator() {
  const { t } = useLingui();
  const shown = useShownGame();
  const [maxWidth, measure] = useThirdOfTopbar();
  if (!shown) return null;

  const { text, href } = shown;
  const label =
    text === "starting"
      ? t`Starting game`
      : text === "playing"
        ? t`In progress`
        : text.words;
  const body = (
    <>
      <GameIcon name={shown.game ?? ""} size={SQUARE} />
      <MapSquare name={shown.map} />
      <span className="min-w-0 truncate">{label}</span>
    </>
  );

  return (
    <div
      ref={measure}
      style={{ maxWidth }}
      className="flex min-w-0 items-center gap-1 rounded-lg border border-border p-0.5 text-xs font-medium text-muted-foreground"
    >
      {href === null ? (
        <div title={label} className={BODY}>
          {body}
        </div>
      ) : (
        <Link
          to={href}
          title={label}
          aria-label={
            shown.opens === "battle"
              ? t`Open the battle room. ${label}`
              : t`Open the screen that launched this game. ${label}`
          }
          className={`${BODY} hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid`}
        >
          {body}
        </Link>
      )}
      <EndGameButton />
    </div>
  );
}

/**
 * A third of the topbar's width, in pixels. A percentage would not do, because
 * the slot the indicator sits in takes its width from what is in it.
 */
function useThirdOfTopbar() {
  const [width, setWidth] = useState<number>();
  const measure = useCallback((node: HTMLElement | null) => {
    const topbar = node?.closest("header");
    if (!topbar) return;
    const update = () => setWidth(topbar.clientWidth / 3 || undefined);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(topbar);
    return () => observer.disconnect();
  }, []);
  return [width, measure] as const;
}

/**
 * The map's minimap, or a mark of the same size. Read from the batch made at
 * startup, so it starts no unitsync worker while a game is running.
 */
function MapSquare({ name }: { name?: string }) {
  const { selected } = useScanTargetSelection();
  const { thumbs } = useUnitsyncThumbnails(
    selected?.enginePath,
    selected?.rootPath,
  );
  const thumb = name ? thumbs.get(name) : undefined;
  return (
    <span
      data-testid="map-square"
      data-state={thumb ? "image" : "placeholder"}
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted/60 ring-1 ring-border/60"
      style={{ width: SQUARE, height: SQUARE }}
    >
      {thumb ? (
        <span className="block size-full">
          <MapThumb
            url={thumb.url}
            width={thumb.width}
            height={thumb.height}
            alt=""
          />
        </span>
      ) : (
        <MapIcon
          className="text-muted-foreground"
          style={{ width: SQUARE / 2, height: SQUARE / 2 }}
        />
      )}
    </span>
  );
}
