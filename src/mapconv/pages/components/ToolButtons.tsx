/**
 * The small buttons in the panel of a tool on the rail (issue #6695): one that shows only
 * its icon, Delete, and the one that puts a thing down.
 */

import { Trans } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import { type LucideIcon, Trash2, X } from "lucide-react";
import { BarTip } from "./BarTip";

/** A button that shows only its icon, with its name in the tip. */
export function ToolButton({
  icon: Icon,
  label,
  keyName,
  what,
  pressed,
  disabled,
  plain,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  /** The key that does the same. */
  keyName?: string;
  /** What it does, or why it is off. */
  what?: string | null;
  /** For one that stays on until it is pressed again. */
  pressed?: boolean;
  disabled?: boolean;
  /** Without a border, for one in the corner of a box. */
  plain?: boolean;
  onClick: () => void;
}) {
  const name = keyName ? `${label} (${keyName})` : label;
  return (
    <BarTip
      tip={
        what ? (
          <>
            <span className="block font-medium">{name}</span>
            {what}
          </>
        ) : (
          name
        )
      }
    >
      <Button
        size="icon"
        variant={plain ? "ghost" : pressed ? "secondary" : "outline"}
        className={cn("size-7", pressed && "border border-primary")}
        aria-label={label}
        aria-pressed={pressed}
        disabled={disabled}
        onClick={onClick}
      >
        <Icon />
      </Button>
    </BarTip>
  );
}

/** Puts down what is in hand, or drops the selection. */
export function PutDownButton({
  label,
  keyName,
  onClick,
}: {
  label: string;
  keyName?: string;
  onClick: () => void;
}) {
  return (
    <ToolButton
      icon={X}
      label={label}
      keyName={keyName}
      plain
      onClick={onClick}
    />
  );
}

/** Deletes what is selected. */
export function DeleteButton({
  disabled,
  onClick,
}: {
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      size="sm"
      variant="outline"
      className="h-7 px-2"
      disabled={disabled}
      onClick={onClick}
    >
      <Trash2 /> <Trans>Delete</Trans>
    </Button>
  );
}
