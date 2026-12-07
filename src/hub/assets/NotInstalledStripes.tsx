/**
 * Diagonal stripes laid over a map picture that came from the hub rather than
 * from an installed archive, so a reader can tell at a glance that the map is
 * not on this machine. Every screen that shows a hub minimap in place of a
 * local one draws this same overlay.
 *
 * The parent must be positioned. The stripes take no pointer, so anything under
 * them stays clickable.
 */
export function NotInstalledStripes({
  large,
}: {
  /** Wider stripes, for a full-size map rather than a thumbnail. */
  large?: boolean;
}) {
  const [stripe, gap] = large ? [20, 46] : [7, 16];
  return (
    <div
      aria-hidden
      data-not-installed
      className="pointer-events-none absolute inset-0"
      style={{
        backgroundImage: `repeating-linear-gradient(135deg, hsl(var(--foreground) / 0.1) 0 ${stripe}px, transparent ${stripe}px ${gap}px)`,
      }}
    />
  );
}

/** Dims a hub picture and takes some colour out of it, alongside the stripes. */
export const NOT_INSTALLED_PICTURE_CLASS = "saturate-[0.35] brightness-75";
