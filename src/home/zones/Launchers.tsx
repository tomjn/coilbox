import { useLingui } from "@lingui/react/macro";
import { useTheme } from "@picoframe/frame";
import type { NavItem } from "@picoframe/plugin-sdk";
import { Rocket } from "lucide-react";
import { contentLauncherStart, type Launcher } from "../../content/bindings";
import { getGameMatcher } from "../../profile/profile";
import { cardIsIconOnly } from "../art";
import { LAUNCHER_ART_TOOLS } from "../contentArt";
import { useInstalledLaunchers } from "../installedLaunchers";
import CardGroup from "./CardGroup";
import LauncherCard from "./LauncherCard";
import LinkCard from "./LinkCard";
import OpenAnnihilationCard, {
  OA_CARD_ID,
  useOpenAnnihilationOffer,
} from "./OpenAnnihilationCard";

/**
 * The welcome page's Launchers group: other games' own programs, started from
 * here. It is not in the sidebar, because none of them is a page in Coilbox.
 *
 * Any profile game filter hides the group. A distribution narrowed to one game
 * should not offer the launchers of others.
 */
export default function Launchers() {
  return getGameMatcher() === null ? <LauncherGroup /> : null;
}

function LauncherGroup() {
  const { t } = useLingui();
  const { resolved } = useTheme();
  const oa = useOpenAnnihilationOffer();
  const installed = useInstalledLaunchers();

  const items: Record<Launcher, NavItem> = {
    bar: {
      id: LAUNCHER_ART_TOOLS.bar,
      label: t`Play Beyond All Reason`,
      icon: Rocket,
    },
    zerok: {
      id: LAUNCHER_ART_TOOLS.zerok,
      label: t`Play Zero-K`,
      icon: Rocket,
    },
  };
  // One height for the row, settled the way ToolCards settles it.
  const compact = [
    ...installed.map((launcher) => items[launcher].id),
    ...(oa.card ? [OA_CARD_ID] : []),
  ].every((id) => cardIsIconOnly(id, undefined, resolved));

  return (
    <CardGroup
      label={t`Launchers`}
      description={t`Start other games you have installed.`}
    >
      {installed.map((launcher) => (
        <LauncherCard
          key={launcher}
          item={items[launcher]}
          compact={compact}
          launch={() => contentLauncherStart({ launcher })}
        />
      ))}
      {oa.card && <OpenAnnihilationCard compact={compact} />}
      {oa.link && <LinkCard items={[oa.link]} />}
    </CardGroup>
  );
}
