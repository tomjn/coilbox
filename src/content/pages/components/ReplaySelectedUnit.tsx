import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatDuration, formatNumber } from "@/lib/format";
import { isProfileHidden } from "../../../profile/hidden";
import type {
  DemoInfo,
  ReplayTrackHeader,
  UnitDatasetEntry,
} from "../../bindings";
import { useUnitsyncUnitBuildpics } from "../../config";
import type {
  ReplayTrackHandle,
  UnitDetail,
  UnitLife,
  UnitTarget,
} from "../../replayTrack";
import { TARGET_KIND } from "../../replayTrack/trackWindow";
import { deathOf, killsBy } from "../../replayUnitKills";
import { useMatchFrameValue } from "../../useMatchClock";
import { useMatchStatsFile } from "../../useMatchStatsFile";
import { useReplayUnits } from "../../useReplayUnits";
import { useTrackVersion } from "./ReplayBoxCount";
import { UnitIcon } from "./UnitIcon";

/** A unit a click chose on the unit map. */
export interface ChosenUnit {
  serial: number;
  def: number;
  team: number;
  /** A frame it was alive at, which is where its life is looked up from. */
  frame: number;
}

/**
 * The chosen unit's whole life, from the track (#5652). Null while it is read,
 * and when no unit is chosen or it could not be read.
 */
export function useUnitLife(
  handle: ReplayTrackHandle,
  chosen: ChosenUnit | null,
): UnitLife | null {
  const [life, setLife] = useState<UnitLife | null>(null);
  const serial = chosen?.serial ?? null;
  const frame = chosen?.frame ?? null;
  useEffect(() => {
    setLife(null);
    if (serial === null || frame === null) return;
    let cancelled = false;
    handle.unitLife(serial, frame).then(
      (found) => {
        if (!cancelled) setLife(found);
      },
      () => {
        // The card still shows what the current window has.
      },
    );
    return () => {
      cancelled = true;
    };
  }, [handle, serial, frame]);
  return life?.serial === serial ? life : null;
}

/**
 * Where the chosen unit died, for inside a map's `[data-map-layer]`. Shown from
 * the frame it died at.
 */
export function DeathMark({
  life,
  matchLastFrame,
  worldWidth,
  worldHeight,
}: {
  life: UnitLife | null;
  matchLastFrame: number;
  worldWidth: number;
  worldHeight: number;
}) {
  const { t } = useLingui();
  const dead = useMatchFrameValue(
    (at) => life !== null && life.last < matchLastFrame && at > life.last,
  );
  if (
    !dead ||
    !life ||
    !Number.isFinite(life.lastX) ||
    !(worldWidth > 0) ||
    !(worldHeight > 0)
  ) {
    return null;
  }
  return (
    <div
      data-death-mark
      role="img"
      aria-label={t`Where the selected unit died`}
      className="pointer-events-none absolute flex size-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-black/70 text-[0.6rem] font-bold leading-none text-white shadow-[0_0_0_1px_rgba(0,0,0,0.8)]"
      style={{
        left: `${(life.lastX / worldWidth) * 100}%`,
        top: `${(life.lastZ / worldHeight) * 100}%`,
      }}
    >
      ×
    </div>
  );
}

const time = (header: ReplayTrackHeader, frame: number) =>
  formatDuration(
    Math.max(0, frame - header.firstFrame) / header.framesPerSecond,
  );

const span = (header: ReplayTrackHeader, frames: number) =>
  formatDuration(Math.max(0, frames) / header.framesPerSecond);

/**
 * The chosen unit at the time on the match clock, for the rail beside the map
 * (#5652): its build picture, name and owner, health, how long it has been
 * alive, its kills and the metal they cost, what its weapons aim at, and its
 * shield and stockpile where it has them. After it dies the card says when and
 * what killed it. Kills come from the match stats file and are left out
 * without one.
 */
export function SelectedUnitCard({
  handle,
  info,
  chosen,
  life,
  owner,
  onClear,
}: {
  handle: ReplayTrackHandle;
  info: DemoInfo;
  chosen: ChosenUnit;
  life: UnitLife | null;
  /** Whose a team is, in words. */
  owner: (team: number) => string;
  onClear: () => void;
}) {
  const { t } = useLingui();
  const { header } = handle;
  const statsOn = !isProfileHidden("analytics.matchStats");
  const file = useMatchStatsFile(statsOn ? (info.gameId ?? null) : null);
  const kills = file.stats?.kills ?? null;
  const frame = useMatchFrameValue((at) => at);
  const version = useTrackVersion(handle);
  // While the frame's window loads, the last reading stays.
  const last = useRef<UnitDetail | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: version says a window has arrived, and is not read in the body.
  const read = useMemo(
    () => handle.unitDetail(chosen.serial, frame),
    [handle, chosen.serial, frame, version],
  );
  if (read !== undefined) last.current = read;
  const detail = read === undefined ? last.current : read;

  const units = useReplayUnits(info, true, "events");
  const byKey = useMemo(() => {
    const out = new Map<string, UnitDatasetEntry>();
    for (const u of units.units ?? []) out.set(u.name.toLowerCase(), u);
    return out;
  }, [units.units]);
  const defName = header.unitDefs[chosen.def] ?? "";
  const entry = byKey.get(defName.toLowerCase());
  const pics = useUnitsyncUnitBuildpics(
    units.selected?.enginePath,
    units.selected?.rootPath,
    units.picturesArchive,
    entry ? [entry.name] : [],
  );
  const noPictures =
    units.source !== null && units.picturesArchive === undefined;
  const nameOf = (name: string) =>
    byKey.get(name.toLowerCase())?.fullName || name || t`unknown unit`;

  const died = life !== null && life.last < header.lastFrame;
  const gone = died && life !== null && frame > life.last;
  const notYet = life !== null && frame < life.first;
  const death = life && kills ? deathOf(kills, life, header.lastFrame) : -1;
  const tally = life && kills ? killsBy(kills, life, frame) : null;
  const type = header.unitTypes[chosen.def];

  const targetWords = (target: UnitTarget) => {
    if (target.unit) {
      const name = nameOf(header.unitDefs[target.unit.def] ?? "");
      const whose = owner(target.unit.team);
      return t`${name}, ${whose}`;
    }
    switch (target.kind) {
      case TARGET_KIND.position:
        return t`the ground`;
      case TARGET_KIND.feature:
        return t`a feature`;
      case TARGET_KIND.projectile:
        return t`a projectile`;
      default:
        return t`something`;
    }
  };

  const deathLine = () => {
    if (!life) return null;
    const when = time(header, life.last);
    if (death < 0 || !kills) return t`Destroyed at ${when}.`;
    const killerType = kills.killerType[death];
    const killerTeam = kills.killerTeam[death];
    if (killerType === null || killerTeam === null) {
      return t`Destroyed at ${when}.`;
    }
    const killer = nameOf(file.stats?.unitTypes?.name[killerType] ?? "");
    const whose = owner(killerTeam);
    return t`Destroyed at ${when} by ${killer}, ${whose}.`;
  };

  const health = detail?.health ?? 0;
  const maxHealth = type?.health ?? 0;
  const healthWords =
    maxHealth > 0
      ? `${formatNumber(Math.round(health * maxHealth))} / ${formatNumber(Math.round(maxHealth))}`
      : `${Math.round(health * 100)}%`;
  const shieldShown =
    detail !== null && ((type?.shieldPower ?? 0) > 0 || detail.shield > 0);
  const targets = detail?.targets ?? [];
  const aimed = [...new Set(targets.map(targetWords))];

  const name = nameOf(defName);
  const whose = owner(chosen.team);
  const killCount = tally
    ? plural(tally.count, { one: "# kill", other: "# kills" })
    : "";
  const killedMetal = tally ? formatNumber(Math.round(tally.metal)) : "";
  const built = Math.round((detail?.build ?? 1) * 100);
  const shield = Math.round((detail?.shield ?? 0) * 100);
  const stockpile = detail?.stockpile ?? 0;
  const appears = life ? time(header, life.first) : "";
  const lived = life
    ? span(header, (gone ? life.last : frame) - life.first)
    : "";
  return (
    <section
      aria-label={t`Selected unit`}
      data-selected-unit
      className="flex flex-col gap-2 rounded-md border border-border/50 p-2 text-xs"
    >
      <div className="flex items-center gap-2">
        <UnitIcon
          size="lg"
          display={entry ? pics?.units[entry.name] : undefined}
          pending={pics === null && !noPictures && entry !== undefined}
        />
        <div className="flex min-w-0 flex-col">
          <p className="truncate font-medium">{name}</p>
          <p className="truncate text-muted-foreground">{whose}</p>
        </div>
      </div>
      {gone ? (
        <p data-unit-death>{deathLine()}</p>
      ) : notYet && life ? (
        <p className="text-muted-foreground">{t`Appears at ${appears}.`}</p>
      ) : detail ? (
        <>
          <div className="flex flex-col gap-0.5">
            <div className="flex justify-between gap-2 tabular-nums">
              <span>
                <Trans>Health</Trans>
              </span>
              <span>{healthWords}</span>
            </div>
            <div
              aria-hidden="true"
              data-health-bar
              className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
            >
              <div
                className="h-full bg-emerald-500"
                style={{ width: `${Math.min(Math.max(health, 0), 1) * 100}%` }}
              />
            </div>
          </div>
          {detail.build < 1 && (
            <p className="tabular-nums">{t`Being built, ${built}% done`}</p>
          )}
          {shieldShown && (
            <p className="tabular-nums">{t`Shield ${shield}% charged`}</p>
          )}
          {detail.stockpile > 0 && (
            <p className="tabular-nums">{t`${stockpile} in its stockpile`}</p>
          )}
          {aimed.length > 0 && (
            <div data-unit-targets>
              <p>
                <Trans>Aiming at</Trans>
              </p>
              <ul className="text-muted-foreground">
                {aimed.map((words) => (
                  <li key={words} className="truncate">
                    {words}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      ) : null}
      {life && !notYet && (
        <p className="tabular-nums">{t`Alive for ${lived}`}</p>
      )}
      {tally && !notYet && (
        <p data-unit-kills className="tabular-nums">
          {t`${killCount}, ${killedMetal} metal destroyed`}
        </p>
      )}
      <Button type="button" variant="outline" size="sm" onClick={onClear}>
        <Trans>Clear selection</Trans>
      </Button>
    </section>
  );
}
