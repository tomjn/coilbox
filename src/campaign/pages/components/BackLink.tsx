import { Trans } from "@lingui/react/macro";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { cameFromMission } from "../../returnState";

/**
 * The link from a mission page back to its campaign. It says which mission the
 * player came from, so the campaign page can put them back where they were.
 * `children` replaces the word "Back", as the briefing's top line does with the
 * campaign's title.
 */
export function BackLink({
  campaignId,
  missionId,
  children,
}: {
  campaignId?: string;
  missionId?: string;
  children?: ReactNode;
}) {
  return (
    <Link
      to={`/campaign/${encodeURIComponent(campaignId ?? "")}`}
      state={missionId && cameFromMission(missionId)}
      className="inline-flex w-fit min-w-0 items-center gap-1 rounded bg-black/30 px-2 py-1 text-xs text-white backdrop-blur-sm hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
    >
      <ArrowLeft className="size-3.5 shrink-0" aria-hidden />{" "}
      {children ?? <Trans>Back</Trans>}
    </Link>
  );
}
