/**
 * Where the selected piece turns: the menu of usual places, the tool that drags
 * the point in the view, and the same point typed (#7278).
 */

import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { Move3d } from "lucide-react";

import { HelpPopover } from "@/components/HelpPopover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { PivotChoice } from "../../pivot";
import type { Vec3 } from "../../snapping";
import { Vec3Row } from "./TransformFields";

export function TurningPoint({
  menu,
  pivot,
  moving,
  disabled,
  onMovingChange,
  onChange,
}: {
  menu: { value: string; choices: PivotChoice[] };
  /** The point, in the piece's own space. */
  pivot: Vec3;
  /** Whether the tool in the view is on. */
  moving: boolean;
  /** While a script plays or a pose is held, which own the pieces. */
  disabled?: boolean;
  onMovingChange: (moving: boolean) => void;
  onChange: (pivot: Vec3) => void;
}) {
  const { t } = useLingui();

  return (
    <div className="mt-2">
      <div className="flex items-center gap-1">
        <span className="text-xs text-muted-foreground">
          <Trans>Turns about</Trans>
        </span>
        <HelpPopover label={t`About the pivot point`}>
          <p>
            <Trans>
              The point this piece turns about, and that its children hang from.
              A leg wants its top, not its middle.
            </Trans>{" "}
            <Trans>Drag the point, type it, or put it on a vertex.</Trans>
          </p>
        </HelpPopover>
      </div>
      <div className="mt-1 flex items-center gap-1">
        <Select
          value={menu.value}
          onValueChange={(id) => {
            const choice = menu.choices.find((option) => option.id === id);
            if (choice) onChange(choice.position);
          }}
        >
          <SelectTrigger
            size="sm"
            className="min-w-0 flex-1"
            aria-label={t`Pivot point`}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {menu.choices.map((choice) => (
              <SelectItem key={choice.id} value={choice.id}>
                {choice.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          size="icon"
          variant={moving ? "default" : "outline"}
          className="size-8 shrink-0"
          disabled={disabled}
          onClick={() => onMovingChange(!moving)}
          aria-pressed={moving}
          aria-label={t`Move the turning point`}
          title={t`Move the turning point`}
        >
          <Move3d size={14} />
        </Button>
      </div>
      <div className="mt-2">
        <Vec3Row
          label={t`Turning point`}
          values={pivot}
          onCommit={(axis, value) => {
            const next: Vec3 = [...pivot];
            next[axis] = value;
            onChange(next);
          }}
        />
      </div>
    </div>
  );
}
