import { cn } from "@picoframe/frame";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { SectionPanel } from "@/components/SectionPanel";
import { hexToRgb } from "../../mapinfoForm";
import { AssetThumb } from "./AssetPreview";

/**
 * One collapsible group of the form, in the scenario editor's card. A shut
 * card shows a thumbnail of each image it holds and a swatch of each colour.
 */
export function Section({
  id,
  className,
  title,
  icon,
  images = [],
  colours = [],
  open,
  onOpenChange,
  children,
}: {
  /** An element id, for a problem's Show button to scroll to. */
  id?: string;
  className?: string;
  title: string;
  icon: LucideIcon;
  /** Paths of the images the section's fields hold, empty ones included. */
  images?: (string | null | undefined)[];
  /** The hex colours the section's fields hold, empty ones included. */
  colours?: string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const thumbs = open ? [] : images.filter((p): p is string => !!p);
  const swatches = open ? [] : colours.filter((c) => hexToRgb(c));

  const panel = (
    <SectionPanel
      dense
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      icon={icon}
      summary={
        <>
          {thumbs.map((path) => (
            <AssetThumb key={path} path={path} />
          ))}
          {swatches.length > 0 && (
            // One strip, so that ten colours leave the title its line.
            <span className="flex h-4 shrink-0 overflow-hidden rounded-sm border border-border">
              {swatches.map((c, i) => (
                <span
                  // biome-ignore lint/suspicious/noArrayIndexKey: two fields can hold the same colour
                  key={i}
                  title={c}
                  className="w-2"
                  style={{ backgroundColor: c }}
                />
              ))}
            </span>
          )}
        </>
      }
    >
      {children}
    </SectionPanel>
  );
  return id ? (
    <div id={id} className={cn("scroll-mt-2", className)}>
      {panel}
    </div>
  ) : (
    panel
  );
}
