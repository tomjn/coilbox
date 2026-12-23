import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Loader2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import { useGameUnits } from "@/content/useGameUnits";
import { errorText } from "@/lib/helpers";
import { useGameFeatures } from "@/lib/mapFeatures/useGameFeatures";
import { mcTaScenery, type TaFit, type TaScenery } from "../../bindings";
import { firstSwaps, ownKinds, placeScenery, type Swap } from "../../taScenery";
import { useFeatureGame } from "../../useCompileFeatures";
import { CommitField, parseNumber } from "./CommitField";
import { TypeList } from "./ScatterFields";

/** The scenery of the map, read again when what it was read from changes. */
function useScenery(
  folder: string,
  map: string,
  archive: string | null,
  fit: TaFit,
) {
  const key = [folder, map, archive, fit].join("\u0000");
  const [read, setRead] = useState<{
    key: string;
    scenery?: TaScenery;
    error?: string;
  }>({ key: "" });
  useEffect(() => {
    // An answer for a map or a fit the author has since changed is dropped.
    let live = true;
    mcTaScenery({ folder, map, archive, fit }).then(
      (scenery) => {
        if (live) setRead({ key, scenery });
      },
      (e) => {
        if (live) setRead({ key, error: errorText(e) });
      },
    );
    return () => {
      live = false;
    };
  }, [folder, map, archive, fit, key]);
  return read.key === key ? read : null;
}

/** What the choices make of the map's scenery. */
export type PlacedScenery = ReturnType<typeof placeScenery>;

/**
 * What takes the place of a Total Annihilation map's trees and rocks (#6439):
 * the game they come from, and a row for each kind. With no game there are only
 * rows for the kinds that can be made as TA has them. `onChange` is told what the choices
 * make, or null while the map or the game is still being read.
 */
export function TaSceneryFields({
  folder,
  map,
  archive,
  fit,
  disabled,
  onChange,
}: {
  folder: string;
  map: string;
  archive: string | null;
  fit: TaFit;
  disabled: boolean;
  onChange: (placed: PlacedScenery | null) => void;
}) {
  const { t } = useLingui();
  const read = useScenery(folder, map, archive, fit);
  const game = useFeatureGame(true);
  const defs = useGameFeatures(game.gameName, undefined, game.gameName !== "");
  const gameUnits = useGameUnits(game.gameName);
  const units = useMemo(
    () => new Set(gameUnits.units.map((u) => u.name.toLowerCase())),
    [gameUnits.units],
  );

  const { gameName } = game;
  const scenery = read?.scenery;
  const noGame = game.answered && game.games.length === 0;
  const unread = noGame && (!!game.error || game.cancelled);
  const gameRead =
    game.gameName !== "" &&
    !defs.loading &&
    !gameUnits.loading &&
    !game.scanning;

  // The author's changes to the first choices. They last as long as the map
  // and the game do, so a change of fit keeps them.
  const editsKey = [folder, map, archive, game.gameName].join("\u0000");
  const [edits, setEdits] = useState<{
    key: string;
    swaps: Record<string, Swap>;
  }>({ key: "", swaps: {} });
  const swaps = useMemo<Record<string, Swap>>(
    () => ({
      ...(scenery && firstSwaps(scenery)),
      ...(edits.key === editsKey ? edits.swaps : {}),
    }),
    [scenery, edits, editsKey],
  );
  const change = (kind: string, more: Partial<Swap>) =>
    setEdits((held) => ({
      key: editsKey,
      swaps: {
        ...(held.key === editsKey ? held.swaps : {}),
        [kind]: { ...swaps[kind], ...more },
      },
    }));

  const placed = useMemo(() => {
    if (!scenery || !(gameRead || noGame)) return null;
    if (!noGame) return placeScenery(scenery, swaps);
    const own = Object.entries(swaps).filter(([, swap]) => swap.to === "own");
    return placeScenery(scenery, Object.fromEntries(own));
  }, [scenery, gameRead, noGame, swaps]);
  useEffect(() => {
    onChange(placed);
    return () => onChange(null);
  }, [placed, onChange]);

  const source = useMemo(
    () =>
      defs.enginePath && defs.dataDir && defs.gameArchive
        ? {
            enginePath: defs.enginePath,
            dataDir: defs.dataDir,
            gameArchive: defs.gameArchive,
          }
        : null,
    [defs.enginePath, defs.dataDir, defs.gameArchive],
  );

  const names = new Map([
    ["trees", t`Trees`],
    ["foliage", t`Foliage`],
    ["shrubs", t`Shrubs`],
    ["rocks", t`Rocks`],
    ["plants", t`Plants`],
    ["spires", t`Spires`],
    ["cars", t`Cars`],
    ["dragonteeth", t`Dragon's teeth`],
    ["gasplants", t`Gas plants`],
    ["arm_corpses", t`Arm wrecks`],
    ["core_corpses", t`Core wrecks`],
    ["heaps", t`Heaps of wreckage`],
    ["other", t`Other`],
  ]);

  if (read?.error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {read.error}
      </p>
    );
  }
  const own = scenery ? ownKinds(scenery) : new Set<string>();
  // Without a game nothing is lost where TA's own scenery can be made.
  const allOwn =
    own.size > 0 && scenery?.kinds.every((kind) => own.has(kind.name));
  const without = allOwn ? null : unread ? (
    <p role="alert" className="text-sm text-destructive">
      <Trans>
        The installed games could not be read, so the project is made without
        the map's trees and rocks.
      </Trans>{" "}
      {game.error}
    </p>
  ) : (
    noGame && (
      <p role="status" className="text-sm text-muted-foreground">
        <Trans>
          No game is installed, so the project is made without the map's trees
          and rocks.
        </Trans>
      </p>
    )
  );
  if (without && own.size === 0) return without;
  if (!scenery || !(gameRead || noGame)) {
    return (
      <p
        role="status"
        className="flex items-center gap-2 text-sm text-muted-foreground"
      >
        <Loader2 className="size-4 animate-spin" aria-hidden />
        <Trans>Reading the map's trees and rocks…</Trans>
      </p>
    );
  }
  if (scenery.kinds.length === 0 && scenery.dropped === 0) return null;
  const needsGame = placed?.features.some(
    (feature) => !placed.models.includes(feature.name),
  );

  return (
    <fieldset disabled={disabled} className="flex flex-col gap-3">
      <legend className="mb-2 text-sm font-medium leading-none">
        <Trans>Trees and rocks</Trans>
      </legend>
      {without}
      {!noGame && (
        <Field label={t`Features from`}>
          <OptionSelect
            value={game.gameName}
            onValueChange={game.chooseGame}
            options={game.games.map((g) => ({ value: g.name, label: g.name }))}
            disabled={disabled}
          />
        </Field>
      )}
      <p role="status" className="text-xs text-muted-foreground">
        {needsGame ? (
          <Trans>The map will need {gameName} to show these features.</Trans>
        ) : (
          <Trans>Choose what replaces each kind.</Trans>
        )}
      </p>
      {scenery.dropped > 0 && (
        <p className="text-xs text-muted-foreground">
          {plural(scenery.dropped, {
            one: "# feature at the map's edges is left out.",
            other: "# features at the map's edges are left out.",
          })}
        </p>
      )}
      {scenery.kinds.map((kind) => {
        if (noGame && !own.has(kind.name)) return null;
        const swap = swaps[kind.name];
        const name = names.get(kind.name) ?? kind.name;
        const count = kind.count.toLocaleString();
        return (
          <fieldset
            key={kind.name}
            className="flex flex-col gap-2 border-t border-border/60 pt-2"
          >
            <legend className="sr-only">{name}</legend>
            <div className="flex items-end gap-3">
              <span className="min-w-0 flex-1 pb-2 text-sm">
                {name} <span className="text-muted-foreground">({count})</span>
              </span>
              <div className="w-32">
                <OptionSelect
                  ariaLabel={t`What replaces ${name}`}
                  value={swap.to}
                  onValueChange={(to) =>
                    change(kind.name, { to: to as Swap["to"] })
                  }
                  options={[
                    ...(own.has(kind.name)
                      ? [{ value: "own", label: t`TA's own` }]
                      : []),
                    ...(noGame
                      ? []
                      : [
                          { value: "features", label: t`Features` },
                          { value: "grass", label: t`Grass` },
                        ]),
                    { value: "none", label: t`None` },
                  ]}
                  disabled={disabled}
                />
              </div>
              {swap.to !== "none" && (
                <div className="w-20">
                  <CommitField
                    label={t`Share (%)`}
                    value={String(swap.share)}
                    onCommit={(text) => {
                      const n = parseNumber(text);
                      if (n !== null)
                        change(kind.name, {
                          share: Math.min(100, Math.max(0, n)),
                        });
                    }}
                  />
                </div>
              )}
            </div>
            {swap.to === "features" && (
              <TypeList
                features={defs.features}
                units={units}
                loading={defs.loading}
                source={source}
                modal
                types={swap.types}
                onChange={(types) => change(kind.name, { types })}
                label={t`Features for ${name}`}
                removeLabel={(type) => t`Stop using ${type}`}
              />
            )}
          </fieldset>
        );
      })}
    </fieldset>
  );
}
