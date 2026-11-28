import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { WidgetCheckProblem } from "@/content/bindings";
import type { WidgetCheck } from "../widgetCheck";

/** What a widget's row says about its update check (issue #5548). A widget that
 *  is up to date, or was not checked, shows nothing. */
export function WidgetUpdateMark({ check }: { check: WidgetCheck | null }) {
  if (check?.state === "update") {
    return (
      <Badge>
        <Trans>Update available</Trans>
      </Badge>
    );
  }
  return check?.state === "failed" ? (
    <CheckFailed problem={check.problem} />
  ) : null;
}

function CheckFailed({ problem }: { problem: WidgetCheckProblem }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-2 text-xs text-muted-foreground"
        >
          <TriangleAlert />
          <Trans>Update check failed</Trans>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-96 break-words text-sm">
        <CheckProblem problem={problem} />
      </PopoverContent>
    </Popover>
  );
}

/** Why a widget's address gave nothing coilbox can use, in words. */
export function CheckProblem({ problem }: { problem: WidgetCheckProblem }) {
  const { t } = useLingui();
  switch (problem.kind) {
    case "unreachable": {
      const { detail } = problem;
      return t`Coilbox could not reach the address: ${detail}`;
    }
    case "status": {
      const { status } = problem;
      return t`The address answered with HTTP status ${status}.`;
    }
    case "tooLarge":
      return t`The file at the address is larger than 512 KiB.`;
    case "notText":
      return t`The file at the address is not text.`;
    case "noInfo": {
      const { detail } = problem;
      return t`Coilbox could not read GetInfo() in the file at the address: ${detail}`;
    }
    case "noHeader":
      return t`The file at the address has no @updateURL line.`;
  }
}
