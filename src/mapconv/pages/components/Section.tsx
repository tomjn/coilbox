import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";

/** One collapsible group of the form, titled with how many fields are set. */
export function Section({
  title,
  count,
  open,
  onOpenChange,
  children,
}: {
  title: string;
  count: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <CollapsibleTrigger className="group flex items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground">
        <ChevronRight
          size={15}
          className="transition-transform group-data-[state=open]:rotate-90"
        />{" "}
        {count > 0 ? `${title} (${count})` : title}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="mt-4">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}
