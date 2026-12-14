import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Input } from "@picoframe/frame";
import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import type { GameItem } from "@/content/bindings";
import { useBrandingEntry, useBrandingImage } from "@/content/branding";
import { isSdd } from "@/content/format";
import { GameCardShell } from "@/content/pages/components/GameCardShell";
import { ScanFailed } from "@/content/pages/components/states";
import { stripVersionSuffix } from "@/content/resolveContent";
import { versionLabel } from "@/lib/utils";
import { type GameVersions, groupGameVersions } from "@/play/installedGames";
import { getGameMatcher } from "@/profile/profile";
import { GameUpdateButton, useGameUpdateOffer } from "./GameUpdateButton";
import { GameVersionChip, gameId } from "./GameVersionChip";

/**
 * One picker tile per game: the shared {@link GameCardShell} wrapped in a
 * stretched button that selects the newest version. The tile shows the selected
 * version when it is one of this game's, and the newest otherwise. A component
 * (not an inline call) so the branding hooks run per game without breaking the
 * rules of hooks in the map.
 */
function GameTile({
  game,
  headers,
  selectedName,
  onSelect,
}: {
  game: GameVersions<GameItem>;
  headers: Map<string, string>;
  selectedName: string;
  onSelect: (name: string) => void;
}) {
  const { t } = useLingui();
  const { versions, latest } = game;
  const newest = versions[0];
  const selected = versions.find((g) => g.name === selectedName);
  const shown = selected ?? newest;
  const older = latest !== undefined && shown !== latest;
  const brand = useBrandingEntry(shown);
  const brandBanner = useBrandingImage(brand?.banner, true);
  const gameName = shown.name;
  const version = shown.info.version;
  const update = useGameUpdateOffer(versions.map((g) => g.name));
  return (
    <GameCardShell
      name={shown.name}
      title={brand?.title ?? shown.name}
      artUrl={brandBanner ?? headers.get(shown.name)}
      alt={t`${gameName} loading screen`}
      version={version}
      subtitle={
        older ? (
          <span className="flex flex-col text-xs text-muted-foreground">
            {version && <span>{versionLabel(version)}</span>}
            <span className="font-medium text-foreground">
              <Trans>Not the latest</Trans>
            </span>
          </span>
        ) : undefined
      }
      sdd={isSdd(shown.primaryArchive)}
      warnings={shown.warnings}
      selected={selected !== undefined}
      footer={
        update ? (
          // Above the tile's stretched select button, like the version chip.
          <GameUpdateButton offer={update} className="relative z-10" />
        ) : undefined
      }
      action={
        versions.length > 1 ? (
          <GameVersionChip
            game={game}
            title={brand?.title ?? stripVersionSuffix(shown.name)}
            selectedName={selectedName}
            onSelect={onSelect}
          />
        ) : undefined
      }
    >
      <button
        type="button"
        onClick={() => onSelect(newest.name)}
        aria-label={newest.name}
        aria-pressed={newest.name === selectedName}
        className="absolute inset-0 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      />
    </GameCardShell>
  );
}

/**
 * A searchable grid of game tiles, one per game, the picker's guts, with no
 * opinion about what it sits in (issue #2995). `GamePickerDrawer` wraps it in its own sheet
 * for a page, and a form already inside a drawer swaps its content for it, the
 * way `MapPickerGrid` is used (issue #2796).
 */
export function GamePickerGrid({
  games,
  headers,
  selectedName,
  onSelect,
  gamesLoading,
  scanError,
}: {
  games: readonly GameItem[];
  /** Batched loading-screen art keyed by game name. A game without any shows
   *  the gradient. */
  headers: Map<string, string>;
  selectedName: string;
  onSelect: (name: string) => void;
  /** The game list is still being scanned, so an empty grid means "not loaded
   *  yet" rather than "no games installed". */
  gamesLoading?: boolean;
  /** The content scan failed with this reason, so an empty grid is not a
   *  claim that nothing is installed. */
  scanError?: string | null;
}) {
  const { t } = useLingui();
  const [query, setQuery] = useState("");
  // A distribution profile can preset a game filter. When it does, the picker
  // only offers that game (matched on name). No profile offers every game.
  const scoped = useMemo(() => {
    const match = getGameMatcher();
    return match ? games.filter((g) => match(g.name)) : games;
  }, [games]);
  const groups = useMemo(() => groupGameVersions(scoped), [scoped]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter(({ versions }) =>
      versions.some(
        (g) =>
          g.name.toLowerCase().includes(q) ||
          g.primaryArchive.name.toLowerCase().includes(q),
      ),
    );
  }, [groups, query]);

  const gameCount = groups.length;
  let empty = t`No games match “${query}”.`;
  if (scoped.length === 0)
    empty = gamesLoading ? t`Reading your games…` : t`No games are installed.`;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-5 pb-1 pt-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={plural(gameCount, {
              one: "Search # game…",
              other: "Search # games…",
            })}
            aria-label={t`Search games`}
            className="pl-9"
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <div className="grid grid-cols-2 content-start gap-3">
          {filtered.map((game) => (
            <GameTile
              key={gameId(game.versions[0])}
              game={game}
              headers={headers}
              selectedName={selectedName}
              onSelect={onSelect}
            />
          ))}
          {filtered.length === 0 && scanError && (
            <div className="col-span-2">
              <ScanFailed noun={t`games`} reason={scanError} />
            </div>
          )}
          {filtered.length === 0 && !scanError && (
            <p className="col-span-2 py-8 text-center text-sm text-muted-foreground">
              {empty}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
