import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { cn, Input, useDrawer } from "@picoframe/frame";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { ConfirmPopover } from "@/components/ConfirmPopover";
import type { SkirmishPreset } from "@/play/presets";

const ROW =
  "flex w-full flex-col gap-0.5 rounded-md border border-border/50 bg-card p-3 text-left hover:border-border hover:bg-muted/40";

/**
 * The user's saved skirmish presets, for a mission to take its setup from.
 * Picking one hands it back via `onPick`, and the caller copies the setup into
 * the mission snapshot.
 *
 * A component of its own, as `ScenarioPickerList` is, because it is reached two
 * ways: through the app's shared drawer when adding a mission, and through a
 * popover inside the mission editor drawer, which cannot open a second drawer
 * without replacing itself.
 */
export function PresetPickerList({
  presets,
  onPick,
  onNavigate,
  initialGameName,
  replacing,
  asMission,
  listClassName,
}: {
  presets: SkirmishPreset[];
  onPick: (preset: SkirmishPreset) => void;
  /** Called when a link out of the picker is followed, to close the surface. */
  onNavigate?: () => void;
  /**
   * Scope the list to this game's presets by default (game detail's "New
   * campaign" action, issue #372). The user can still clear it to see every
   * preset.
   */
  initialGameName?: string;
  /** Picking replaces a setup the mission has, so each row asks first. */
  replacing?: boolean;
  /** Picking adds a mission, so the empty list says to attach it as one. */
  asMission?: boolean;
  listClassName?: string;
}) {
  const { t } = useLingui();
  const [query, setQuery] = useState("");
  const [gameFilter, setGameFilter] = useState(initialGameName);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return presets.filter((p) => {
      if (gameFilter && p.gameName !== gameFilter) return false;
      if (q && !p.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [presets, query, gameFilter]);

  if (presets.length === 0 && asMission) {
    return (
      <p className="text-sm text-muted-foreground">
        <Trans>
          No skirmish presets yet. Set up a game on the{" "}
          <Link
            className="font-medium underline underline-offset-4"
            to="/play/skirmish"
            onClick={onNavigate}
          >
            Play → Singleplayer
          </Link>{" "}
          screen and save it as a preset, then attach it here as a mission.
        </Trans>
      </p>
    );
  }

  if (presets.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        <Trans>
          No skirmish presets yet. Set up a game on the{" "}
          <Link
            className="font-medium underline underline-offset-4"
            to="/play/skirmish"
            onClick={onNavigate}
          >
            Play → Singleplayer
          </Link>{" "}
          screen and save it as a preset, then use it here.
        </Trans>
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {gameFilter && (
        <p className="text-xs text-muted-foreground">
          <Trans>
            Showing presets for{" "}
            <span className="text-foreground">{gameFilter}</span>.{" "}
            <button
              type="button"
              className="underline underline-offset-4"
              onClick={() => setGameFilter(undefined)}
            >
              Show all
            </button>
          </Trans>
        </p>
      )}
      <Input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t`Search presets…`}
        className="h-8"
      />
      <ul className={cn("flex flex-col gap-1.5", listClassName)}>
        {filtered.map((p) => {
          const gameName = p.gameName || t`No game`;
          const mapName = p.mapName || t`No map`;
          const participants = p.participants.length;
          const presetName = p.name;
          const row = (
            <>
              <span className="truncate text-sm font-medium">{p.name}</span>
              <span className="truncate text-xs text-muted-foreground">
                {plural(participants, {
                  one: `${gameName} · ${mapName} · # participant`,
                  other: `${gameName} · ${mapName} · # participants`,
                })}
              </span>
            </>
          );
          return (
            <li key={p.id}>
              {replacing ? (
                <ConfirmPopover
                  triggerProps={{
                    variant: "outline",
                    className: cn(
                      ROW,
                      "h-auto items-stretch justify-start font-normal",
                    ),
                  }}
                  heading={t`Replace this mission's setup with ${presetName}?`}
                  description={
                    <Trans>
                      Its game, map, opponents, start positions and mod options
                      are replaced.
                    </Trans>
                  }
                  confirmLabel={t`Replace setup`}
                  busyLabel={t`Replacing…`}
                  onConfirm={() => onPick(p)}
                >
                  {row}
                </ConfirmPopover>
              ) : (
                <button type="button" onClick={() => onPick(p)} className={ROW}>
                  {row}
                </button>
              )}
            </li>
          );
        })}
        {filtered.length === 0 && gameFilter && (
          <li className="text-xs text-muted-foreground">
            <Trans>
              No presets for {gameFilter}.{" "}
              <button
                type="button"
                className="underline underline-offset-4"
                onClick={() => setGameFilter(undefined)}
              >
                Show all
              </button>
            </Trans>
          </li>
        )}
        {filtered.length === 0 && !gameFilter && (
          <li className="text-xs text-muted-foreground">
            <Trans>No presets match.</Trans>
          </li>
        )}
      </ul>
    </div>
  );
}

/** The picker as the app's shared drawer, for taking a setup from a preset. */
export function PresetPickerDrawer({
  presets,
  onPick,
  initialGameName,
  asMission,
}: {
  presets: SkirmishPreset[];
  onPick: (preset: SkirmishPreset) => void;
  initialGameName?: string;
  asMission?: boolean;
}) {
  const drawer = useDrawer();
  return (
    <PresetPickerList
      presets={presets}
      asMission={asMission}
      initialGameName={initialGameName}
      onNavigate={() => drawer.close()}
      onPick={(preset) => {
        onPick(preset);
        drawer.close();
      }}
    />
  );
}
