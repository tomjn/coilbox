import { cn } from "@picoframe/frame";
import { useState } from "react";

/**
 * A lobby server's icon from the hub, drawn small beside the server's name. It
 * is decoration, since the name is always next to it, so it has no alt text. It
 * draws nothing when there is no address, and nothing again if the picture
 * will not load, so a broken image never shows.
 */
export function LobbyServerIcon({
  url,
  className,
}: {
  url: string | null | undefined;
  className?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!url || failed === url) return null;
  return (
    <img
      src={url}
      alt=""
      aria-hidden
      data-testid="lobby-server-icon"
      className={cn("size-4 shrink-0 rounded-sm object-contain", className)}
      onError={() => setFailed(url)}
    />
  );
}
