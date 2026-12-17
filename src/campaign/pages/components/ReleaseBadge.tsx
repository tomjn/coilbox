import { Trans } from "@lingui/react/macro";
import { Badge } from "@/components/ui/badge";
import type { Release } from "../../../scenario/release";

/**
 * The status of a mission or scenario that is not Ready (issue #6214). "Hidden"
 * only reaches an author, because players are never shown a hidden one.
 */
export function ReleaseBadge({ release }: { release: Release }) {
  return (
    <span className="flex shrink-0 gap-1">
      <Badge variant="outline" className="text-[10px]">
        {release.status === "draft" ? (
          <Trans>Draft</Trans>
        ) : (
          <Trans>Coming soon</Trans>
        )}
      </Badge>
      {release.players === "hidden" && (
        <Badge variant="secondary" className="text-[10px]">
          <Trans>Hidden</Trans>
        </Badge>
      )}
    </span>
  );
}
