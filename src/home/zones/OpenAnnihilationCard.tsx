import { useLingui } from "@lingui/react/macro";
import type { NavItem } from "@picoframe/plugin-sdk";
import { Channel } from "@tauri-apps/api/core";
import { OpenAnnihilationIcon } from "../../multiplayer/OpenAnnihilationIcon";
import { useOpenAnnihilation } from "../../multiplayer/openAnnihilation";
import { type OaEvent, playOaLaunch } from "../../play/bindings";
import { getGameMatcher } from "../../profile/profile";
import { OA_CARD_ID } from "../openAnnihilationArt";
import LauncherCard from "./LauncherCard";

export { OA_CARD_ID };

/** Where the Get Open Annihilation link goes when OA is not set up. */
export const CORE_PRIME_URL = "https://play.coreprime.net";

/**
 * Which shape Open Annihilation takes on the home page (issue #4973): a `card`
 * once the program path is set, a `link` out to Core Prime until then, and
 * neither under a profile's game filter. The grid reads it so the row's height
 * counts the card's picture only while the card is showing.
 */
export function useOpenAnnihilationOffer(): {
  card: boolean;
  link: NavItem | null;
} {
  const { t } = useLingui();
  const [program] = useOpenAnnihilation();
  if (getGameMatcher() !== null) return { card: false, link: null };
  if (program) return { card: true, link: null };
  return {
    card: false,
    link: {
      id: OA_CARD_ID,
      label: t`Get Open Annihilation`,
      icon: OpenAnnihilationIcon,
      href: CORE_PRIME_URL,
    },
  };
}

/**
 * The welcome card for Open Annihilation (issue #4945), in the Launchers group.
 *
 * With the program path from #4943 set, pressing it starts OA with no arguments
 * of its own, so its intro plays. Without one it draws nothing: the group shows
 * a Get Open Annihilation link chip instead (issue #4973), so a game the player
 * has not installed does not take a picture's footprint.
 *
 * Its picture is that of `openAnnihilationArt.ts` unless a distribution
 * overrides it.
 *
 * The launch rejects with a message when the stored path has gone stale, when
 * OA refuses an option, and while another OA runs.
 */
export default function OpenAnnihilationCard({
  compact = false,
}: {
  compact?: boolean;
}) {
  const { t } = useLingui();
  const [program] = useOpenAnnihilation();
  if (getGameMatcher() !== null || !program) return null;

  return (
    <LauncherCard
      item={{
        id: OA_CARD_ID,
        label: t`Play Open Annihilation`,
        icon: OpenAnnihilationIcon,
      }}
      compact={compact}
      launch={() =>
        // One channel per call: a channel reused across commands stops delivering.
        playOaLaunch({
          executable: program.path,
          args: [],
          runId: crypto.randomUUID(),
          onEvent: new Channel<OaEvent>(),
        })
      }
    />
  );
}
