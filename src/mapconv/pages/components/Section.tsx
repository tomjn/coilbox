import { plural } from "@lingui/core/macro";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { SectionPanel } from "@/components/SectionPanel";
import { AssetThumb } from "./AssetPreview";

/**
 * One collapsible group of the form, in the scenario editor's card. A shut
 * card says how many of its fields are set, and shows a thumbnail of each
 * image it holds.
 */
export function Section({
  title,
  icon,
  count,
  images = [],
  open,
  onOpenChange,
  children,
}: {
  title: string;
  icon: LucideIcon;
  count: number;
  /** Paths of the images the section's fields hold, empty ones included. */
  images?: (string | null | undefined)[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const thumbs = open ? [] : images.filter((p): p is string => !!p);
  const summary = (
    <>
      {thumbs.map((path) => (
        <AssetThumb key={path} path={path} />
      ))}
      {count > 0 &&
        plural(count, { one: "# field set", other: "# fields set" })}
    </>
  );

  return (
    <SectionPanel
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      icon={icon}
      summary={summary}
    >
      {children}
    </SectionPanel>
  );
}
