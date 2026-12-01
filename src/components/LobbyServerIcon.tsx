import { cn } from "@picoframe/frame";
import { useCachedImage } from "@/content/branding";

/**
 * A lobby server's icon from the hub, drawn small beside the server's name. It
 * is fetched once through the Rust image proxy and kept on disk, as the game
 * pictures are, so it also shows offline. It is decoration, since the name is
 * always next to it, so it has no alt text. It draws nothing when there is no
 * address, while the picture loads, and when the proxy cannot fetch it.
 */
export function LobbyServerIcon({
  url,
  className,
}: {
  url: string | null | undefined;
  className?: string;
}) {
  const src = useCachedImage(url ? [url] : undefined);
  if (!src) return null;
  return (
    <img
      src={src}
      alt=""
      aria-hidden
      data-testid="lobby-server-icon"
      className={cn("size-4 shrink-0 rounded-sm object-contain", className)}
    />
  );
}
