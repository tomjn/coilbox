import { Trans, useLingui } from "@lingui/react/macro";
import { X } from "lucide-react";
import { useRef, useState } from "react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import type { BrandingScreenshot } from "../../branding";
import { useBrandingImage } from "../../branding";

/** One thumbnail resolved via the image proxy; click opens the lightbox. */
function Thumb({
  shot,
  onOpen,
}: {
  shot: BrandingScreenshot;
  onOpen: (
    dataUrl: string,
    caption: string | undefined,
    thumb: HTMLElement,
  ) => void;
}) {
  const dataUrl = useBrandingImage(shot.urls, true);
  if (!dataUrl) return null;
  return (
    <button
      type="button"
      onClick={(e) => onOpen(dataUrl, shot.caption, e.currentTarget)}
      className="relative aspect-video w-40 shrink-0 overflow-hidden rounded-md border border-border/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
    >
      <img
        src={dataUrl}
        alt={shot.caption ?? ""}
        className="size-full object-cover"
      />
    </button>
  );
}

/**
 * A horizontal strip of branding screenshots with a click-to-open lightbox. Each
 * thumbnail resolves through the same cached image proxy as banners/logos.
 */
export function BrandingScreenshots({
  shots,
}: {
  shots: BrandingScreenshot[];
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState<{ url: string; caption?: string } | null>(
    null,
  );
  // What gets the focus back when the lightbox closes.
  const opener = useRef<HTMLElement | null>(null);
  if (shots.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-medium">
        <Trans>Screenshots</Trans>
      </h2>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {shots.map((s, i) => (
          <Thumb
            key={s.urls[0] ?? i}
            shot={s}
            onOpen={(url, caption, thumb) => {
              opener.current = thumb;
              setOpen({ url, caption });
            }}
          />
        ))}
      </div>
      <Dialog open={open !== null} onOpenChange={() => setOpen(null)}>
        {open && (
          <DialogContent
            showCloseButton={false}
            aria-describedby={undefined}
            className="inset-0 flex max-w-none translate-x-0 translate-y-0 flex-col items-center justify-center gap-3 rounded-none border-0 bg-black/60 p-8 sm:max-w-none"
            onClick={() => setOpen(null)}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              opener.current?.focus();
            }}
          >
            <DialogClose
              className="absolute right-4 top-4 rounded bg-white/10 p-2 text-white hover:bg-white/20"
              aria-label={t`Close`}
            >
              <X className="size-5" />
            </DialogClose>
            <img
              src={open.url}
              alt={open.caption ?? ""}
              className="max-h-[80vh] max-w-[90vw] rounded-lg object-contain"
            />
            <DialogTitle
              className={
                open.caption ? "text-sm font-normal text-white/90" : "sr-only"
              }
            >
              {open.caption ?? t`Screenshot`}
            </DialogTitle>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}
