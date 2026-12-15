import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { SectionPanel } from "@/components/SectionPanel";
import { AssetThumb } from "./AssetPreview";

/**
 * One collapsible group of the form, in the scenario editor's card. A shut
 * card shows a thumbnail of each image it holds.
 */
export function Section({
  title,
  icon,
  images = [],
  open,
  onOpenChange,
  children,
}: {
  title: string;
  icon: LucideIcon;
  /** Paths of the images the section's fields hold, empty ones included. */
  images?: (string | null | undefined)[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const thumbs = open ? [] : images.filter((p): p is string => !!p);

  return (
    <SectionPanel
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      icon={icon}
      summary={thumbs.map((path) => <AssetThumb key={path} path={path} />)}
    >
      {children}
    </SectionPanel>
  );
}
