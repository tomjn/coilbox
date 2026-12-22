import type { NavItem } from "@picoframe/plugin-sdk";
import { useState } from "react";
import { describeError } from "@/i18n/uiError";
import { ToolCard } from "./ToolCards";

/**
 * A card that starts another program. When that fails, the reason shows under
 * the card until the next press, which tries again.
 */
export default function LauncherCard({
  item,
  compact,
  launch,
}: {
  item: NavItem;
  compact: boolean;
  launch: () => Promise<unknown>;
}) {
  const [error, setError] = useState<string | null>(null);

  const press = async () => {
    setError(null);
    try {
      await launch();
    } catch (e) {
      setError(describeError(e));
    }
  };

  return (
    <div className="flex w-full flex-col gap-2 sm:w-64">
      <ToolCard item={item} compact={compact} onPress={press} />
      {error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
