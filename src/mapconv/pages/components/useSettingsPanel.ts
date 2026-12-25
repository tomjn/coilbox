import { type RefObject, useState } from "react";
import { usePanelOpen } from "@/lego/panels";

/** Who opened or hid the settings for now. A tool's are gone with the tool. */
interface Asked {
  open: boolean;
  by: "author" | "tool";
}

/**
 * Whether the Compile page's settings are on screen. What the author chose is
 * saved. What a narrow page, a tool or a problem does to them is not, so it never
 * changes how the page opens next time.
 */
export function useSettingsPanel(
  narrow: boolean,
  panel: RefObject<HTMLElement | null>,
) {
  const [chosen, setChosen] = usePanelOpen("mapconv.compile");
  const [asked, setAsked] = useState<Asked | null>(null);
  const isOpen = (a: Asked | null, tight = narrow) =>
    a ? a.open : !tight && chosen;

  const [was, setWas] = useState(narrow);
  if (was !== narrow) {
    setWas(narrow);
    const next = asked?.by === "author" ? null : asked;
    // A field saves when it is left, and one that is hidden may never say so.
    // Read here, because by the time an effect runs the panel is hidden.
    const inUse =
      isOpen(asked, was) && !!panel.current?.contains(document.activeElement);
    setAsked(
      inUse && !isOpen(next, narrow) ? { open: true, by: "author" } : next,
    );
  }

  const open = isOpen(asked);
  return {
    open,
    /** The author's button. */
    toggle: () => {
      if (narrow) {
        setAsked({ open: !open, by: "author" });
        return;
      }
      setChosen(!open);
      setAsked(null);
    },
    /** For a tool, until it is put down. */
    openForTool: () =>
      setAsked((a) => (isOpen(a) ? a : { open: true, by: "tool" })),
    /** For something the author asked to see, which stays. */
    openToShow: () =>
      setAsked((a) =>
        isOpen(a) && a?.by !== "tool" ? a : { open: true, by: "author" },
      ),
    toolPutDown: () => setAsked((a) => (a?.by === "tool" ? null : a)),
  };
}
