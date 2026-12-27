import { plural, t } from "@lingui/core/macro";
import { useLingui as useLocale } from "@lingui/react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import { Loader2 } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ToggleGroup } from "@/components/ui/toggle-group";
import {
  NOT_INSTALLED_PICTURE_CLASS,
  NotInstalledStripes,
} from "@/hub/assets/NotInstalledStripes";
import { cancelViewFrame, requestViewFrame } from "@/lib/viewHold";
import type { DemoInfo, ReplayTrackHeader } from "../../bindings";
import { playerTeam } from "../../matchStats";
import {
  ANALYSIS_ACTION_ATTRIBUTE,
  ANALYSIS_SECTION_ID,
} from "../../replayAnalysis";
import type { WorldBox } from "../../replayBoxCount";
import { startDots } from "../../replayMapLayers";
import type { MapLayer } from "../../replayMapLayerToggles";
import type { ReplayClock } from "../../replayMapView/clock";
import { LEAST_ICON_EDGE } from "../../replayMapView/icons";
import {
  createMapView,
  type MapView,
  type MapViewStatus,
  type PickedUnit,
  type PickedWreck,
} from "../../replayMapView/loop";
import type { PaintCounts, TeamStyle } from "../../replayMapView/paint";
import {
  type RangeRings,
  RING_KINDS,
  RING_STYLES,
  type RingKind,
  rangeRings,
} from "../../replayMapView/rings";
import type { Direction } from "../../replayMapView/scene";
import { paramColours } from "../../replayMapView/states";
import { TIMELINE_KEYS } from "../../replayMapView/timelineKeys";
import { layerStyle, scales, toBox, toMap } from "../../replayMapView/zoom";
import { teamLabel } from "../../replaySideLabel";
import type { ReplayTrackError, ReplayTrackHandle } from "../../replayTrack";
import { useUnitMapBars } from "../../unitMapBars";
import {
  useUnitCircles,
  useUnitMapCloakRadius,
  useUnitMapShields,
} from "../../unitMapCircles";
import { type UnitDrawing, useUnitDrawing } from "../../unitMapDrawing";
import { useUnitMapDrawings } from "../../unitMapDrawings";
import { useUnitMapExplosions } from "../../unitMapExplosions";
import { useUnitMapRings } from "../../unitMapRings";
import { useUnitMapStates } from "../../unitMapStates";
import {
  useUnitMapBuilderLines,
  useUnitMapTargetLines,
} from "../../unitMapTargets";
import { useViewAs } from "../../unitMapViewAs";
import { useMapZoom } from "../../useMapZoom";
import { useMatchClock } from "../../useMatchClock";
import { usePrimaryPlayer } from "../../usePrimaryPlayer";
import { useReplayChat } from "../../useReplayChat";
import { useMapLayerToggles } from "../../useReplayMapLayers";
import { useReplayStartAreas } from "../../useReplayStartAreas";
import { useSpawnedStarts } from "../../useSpawnedStarts";
import { useUnitMapIcons } from "../../useUnitMapIcons";
import { useUnitMapStyles } from "../../useUnitMapStyles";
import { RailSwitch } from "./RailSwitch";
import { BattleArea, useBattleZoom } from "./ReplayBattleArea";
import { BoxCountPanel, SelectedBox, useBoxSelect } from "./ReplayBoxCount";
import {
  flatMapBox,
  LayerSwitches,
  MapHelp,
  MapZoomButtons,
  ReplayMapLayout,
  ZoomHelp,
} from "./ReplayMapRail";
import {
  type ChosenUnit,
  DeathMark,
  SelectedUnitCard,
  useUnitLife,
} from "./ReplaySelectedUnit";
import { StartAreas, StartDotMarks } from "./ReplayStartAreas";
import { ownedByTarget, useTimelineKeys } from "./ReplayTimelineDock";
import { ViewAsChoice } from "./ReplayViewAs";

/** Said under the analysis and recording section, which has already said the
 *  track is out of date. This says what that means here. */
export const staleWords = () =>
  t`The track has to be recorded again before the match can be shown here.`;

const capital = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;

/** The keys that move between units from the picture's Tab stop (#3966). */
const ARROWS: Record<string, Direction | undefined> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};

export function faultWords(error: ReplayTrackError): string {
  const { fault } = error;
  switch (fault.kind) {
    case "stale":
      return staleWords();
    case "missing":
      return t`The recorded track is no longer on this computer.`;
    case "otherGame":
      return t`The track stored for this replay belongs to another match, so it is not shown.`;
    case "unknownFormat": {
      const { field, found, expected } = fault;
      return t`The recorded track is not shown: its ${field} is ${found} and this version of coilbox reads ${expected}.`;
    }
    case "noSuchWindow": {
      const windowIndex = fault.window;
      return t`The recorded track could not be read. It has no window ${windowIndex}.`;
    }
    case "unreadable":
    case "corruptWindow":
    case "io": {
      const reason = capital(fault.message);
      return t`The recorded track could not be read. ${reason}.`;
    }
  }
}

/**
 * Why there is no picture, and the way to the section that can make one. The
 * button that records is in that section and is not repeated here.
 */
export function NotShown({ words }: { words: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p>{words}</p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          const section = document.getElementById(ANALYSIS_SECTION_ID);
          section?.scrollIntoView({ block: "nearest" });
          section
            ?.querySelector<HTMLElement>(`[${ANALYSIS_ACTION_ATTRIBUTE}]`)
            ?.focus();
        }}
      >
        <Trans>Go to recording</Trans>
      </Button>
    </div>
  );
}

/** The layers of the map card's rail that the unit map draws. The same two
 *  switches steer the flat map, so one choice holds in both modes. */
const UNIT_MAP_LAYERS: readonly MapLayer[] = ["startBoxes", "starts"];

/** What the marks are and how the timeline moves them. Behind the help button. */
function Legend({
  boxes,
  dots,
  drawing,
}: {
  boxes: boolean;
  dots: boolean;
  drawing: UnitDrawing;
}) {
  useLocale();
  const leastIcon = LEAST_ICON_EDGE;
  return (
    <>
      <p className="text-muted-foreground">
        <Trans>
          From playing the match back with coilbox's own recorder. Nothing here
          runs the game.
        </Trans>
      </p>
      {drawing === "icons" ? (
        <>
          <p>
            <Trans>
              An icon is a unit, drawn as the game draws it on its own map, in
              the colour of its player's line in the chart. A unit still being
              built is faint. An icon is never smaller than {leastIcon} pixels,
              so small units look bigger than they are. A unit whose icon is not
              known is a rectangle, as is every unit while the icons load.
            </Trans>
          </p>
          <p>
            <Trans>
              Footprints, in the switch beside the map, draws each unit as a
              rectangle the size of its footprint instead.
            </Trans>
          </p>
        </>
      ) : (
        <p>
          <Trans>
            A rectangle is a unit, in the colour of its player's line in the
            chart and the size of its footprint, with a line the way it faces. A
            unit still being built is faint. On a large map a mark is never
            smaller than 3 pixels, so small units look bigger than they are.
          </Trans>
        </p>
      )}
      <p>
        <Trans>
          A player unticked in the players table has faint units. Point at a
          player in the table and their units get a white edge while everyone
          else's go faint.
        </Trans>
      </p>
      <p>
        <Trans>
          A pale line is a projectile, drawn along the way it is moving. A grey
          square is a wreck, or anything else left on the map during the match.
        </Trans>
      </p>
      <p>
        <Trans>
          A yellow circle that grows and fades is an explosion: a projectile
          landing, or, larger, a unit destroyed. Debris landing makes none. The
          Explosions switch turns them off.
        </Trans>
      </p>
      <p>
        <Trans>
          A cloaked unit is part see-through with a dashed ring. A unit inside a
          transport is not drawn, and the transport has the number it carries
          above its left side. Where a unit is large enough on screen, a violet
          diamond beside it means it is stunned, a yellow number is a silo's
          stockpile, and coloured dots under it are states the game records,
          named in the key. The States switch turns these off.
        </Trans>
      </p>
      <p>
        <Trans>
          Where a unit is large enough on screen, a bar under it shows its
          health while it is damaged, green falling to red, and a blue bar shows
          how far it is built. The Bars switch turns them off.
        </Trans>
      </p>
      <p>
        <Trans>
          The Targets switch draws a thin line from each unit to what it is
          shooting at, and Builder work a dashed line to what it is building,
          repairing or reclaiming. A selected unit shows only its own lines and
          the lines aimed at it.
        </Trans>
      </p>
      {boxes && (
        <p>
          <Trans>A start box is where a team was allowed to start.</Trans>
        </p>
      )}
      {dots && (
        <p>
          <Trans>
            A dot is where a player's start was set before the game. The engine
            can move a start into its start box, so the commander may have
            appeared a short way off.
          </Trans>
        </p>
      )}
      {(boxes || dots) && (
        <p>
          <Trans>
            Start boxes and dots are drawn under the units, so they never hide
            one.
          </Trans>
        </p>
      )}
      <p>
        <Trans>
          Point at a unit to name it. Click one to keep it named and see its
          card beside the map, with its health, how long it has been alive and
          what its weapons aim at. With an analysed replay the card also has its
          kills and the metal they cost. After the unit dies the card says when
          and what killed it, and a cross marks where. Click the ground or press
          Escape to let it go. With a box drawn, Escape clears the box first.
        </Trans>
      </p>
      <p>
        <Trans>
          From the keyboard, press Tab until the picture has a ring round it. An
          arrow key then names the nearest unit that way, starting from the
          middle of what is showing. Enter keeps it, as a click does, and Escape
          lets it go. Here Left and Right move between units, and with Shift
          they still move the time.
        </Trans>
      </p>
      <p>
        <Trans>
          In the timeline at the bottom of the page, the knob sets the time and
          the buttons play the match forward or in reverse, at the speed beside
          them. A tall bar is a unit destroyed, a dot is a chat line and a
          diamond is a player joining, pausing, resigning, giving everything
          away, leaving or a team dying, taken from the replay and its analysis.
          A chat dot is green for allies, blue for spectators, violet for
          whispers and hollow for the system. Marks that would touch are drawn
          as one, larger, and clicking it goes to the earliest event in it. A
          replay that has not been analysed has no kills. The address holds the
          time, so a link opens at that moment.
        </Trans>
      </p>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5">
        {TIMELINE_KEYS.map((row) => (
          <div key={row.show} className="contents">
            <dt className="font-medium">{row.show}</dt>
            <dd>{row.does}</dd>
          </div>
        ))}
      </dl>
      <p className="text-muted-foreground">
        <Trans>The keys work while focus is in the map or the timeline.</Trans>
      </p>
      <ZoomHelp />
      <p>
        <Trans>
          Hold Shift and drag to draw a box. Beside the map, each side's units
          in the box are counted with what they are worth in metal, as the match
          plays. A unit still being built counts for the part that is built, and
          a unit in a transport counts where its transport is. Escape clears the
          box.
        </Trans>
      </p>
      <p className="text-muted-foreground">
        <Trans>
          While focus is in the map, + and - zoom rather than change the speed.
        </Trans>
      </p>
    </>
  );
}

/** Whose colour is whose, in the rail under the map. */
function TeamKey({
  header,
  styles,
}: {
  header: ReplayTrackHeader;
  styles: ReadonlyMap<number, TeamStyle>;
}) {
  return (
    <ul className="flex flex-col gap-1 text-xs">
      {header.teams.map((team) => (
        <li key={team.id} className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-2.5 shrink-0 rounded-[2px] border border-foreground/40"
            style={{
              backgroundColor:
                styles.get(team.id)?.fill ?? `rgb(${team.colour.join(", ")})`,
            }}
          />
          {ownerWords(header, team.id)}
        </li>
      ))}
    </ul>
  );
}

/** What each parameter dot's colour means, by the parameter's own name. */
export function StateKey({
  names,
  colours,
}: {
  names: readonly string[];
  colours: readonly string[];
}) {
  if (names.length === 0) return null;
  return (
    <ul data-state-key className="flex flex-col gap-1 text-xs">
      {names.map((name, i) => (
        <li key={name} className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-2.5 shrink-0 rounded-full border border-foreground/40"
            style={{ backgroundColor: colours[i] }}
          />
          {name}
        </li>
      ))}
    </ul>
  );
}

/**
 * The chosen unit's range rings from the header's unit types, or null with
 * the Rings switch off, no unit chosen or no facts in the track.
 */
export function useChosenRings(
  header: ReplayTrackHeader | null,
  chosen: ChosenUnit | null,
  on: boolean,
): RangeRings | null {
  const types = header?.unitTypes;
  const serial = chosen?.serial;
  const def = chosen?.def;
  return useMemo(
    () =>
      on && types && serial !== undefined && def !== undefined
        ? rangeRings(types, serial, def)
        : null,
    [on, types, serial, def],
  );
}

/** What each of the chosen unit's rings is, drawn in its own line. */
export function RingKey({ rings }: { rings: RangeRings | null }) {
  const { t: tr } = useLingui();
  if (!rings) return null;
  const words: Record<RingKind, string> = {
    weapon: tr`Weapon range`,
    sight: tr`Sight`,
    radar: tr`Radar`,
  };
  const shown = RING_KINDS.filter((kind) =>
    rings.rings.some((ring) => ring.kind === kind),
  );
  return (
    <div data-ring-key className="flex flex-col gap-1 text-xs">
      <ul className="flex flex-col gap-1">
        {shown.map((kind) => (
          <li key={kind} className="flex items-center gap-1.5">
            <svg
              aria-hidden="true"
              width="16"
              height="6"
              className="shrink-0"
              viewBox="0 0 16 6"
            >
              <line
                x1="0"
                y1="3"
                x2="16"
                y2="3"
                stroke={RING_STYLES[kind].colour}
                strokeWidth="2"
                strokeDasharray={RING_STYLES[kind].dash.join(" ") || undefined}
              />
            </svg>
            {words[kind]}
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground">
        <Trans>Ranges as the match began.</Trans>
      </p>
    </div>
  );
}

/** Whose a team is, in words, so two teams are told apart without colour. */
/** The space between the unit's name and its ring or the map's edge, in CSS
 *  pixels. */
const NAME_GAP = 4;

/**
 * Puts the unit's name just above its ring, or below it where the ring is too
 * near the map's top, and inside the map's sides. Hidden while no unit is
 * ringed. `ring` is in canvas pixels, which the canvas's size on the page
 * turns into CSS pixels.
 */
export function placeName(
  label: HTMLElement | null,
  canvas: HTMLCanvasElement | null,
  ring: PaintCounts["ring"],
): void {
  if (!label || !canvas) return;
  const box = canvas.getBoundingClientRect();
  if (
    !ring ||
    box.width === 0 ||
    canvas.width === 0 ||
    ring.x < 0 ||
    ring.y < 0 ||
    ring.x > canvas.width ||
    ring.y > canvas.height
  ) {
    label.style.visibility = "hidden";
    return;
  }
  const k = box.width / canvas.width;
  const width = label.offsetWidth;
  const height = label.offsetHeight;
  const left = Math.min(
    Math.max(ring.x * k - width / 2, NAME_GAP),
    box.width - width - NAME_GAP,
  );
  const above = (ring.y - ring.radius) * k - NAME_GAP - height;
  const below = (ring.y + ring.radius) * k + NAME_GAP;
  label.style.left = `${Math.max(left, 0)}px`;
  label.style.top = `${above >= NAME_GAP ? above : below}px`;
  label.style.visibility = "visible";
}

export function ownerWords(header: ReplayTrackHeader, teamId: number): string {
  const team = header.teams.find((candidate) => candidate.id === teamId);
  if (!team) return t`no team`;
  const slot = team.id + 1;
  const owner = team.leader || t`player ${slot}`;
  const side = teamLabel(team.allyTeam);
  return team.isAi ? t`${owner} (AI), ${side}` : t`${owner}, ${side}`;
}

/** What a wreck's name on the map says (#3967): its feature definition and
 *  whose it is. */
export function wreckWords(
  header: ReplayTrackHeader,
  wreck: Pick<PickedWreck, "def" | "team">,
): string {
  const name = header.featureDefs[wreck.def] ?? t`unknown feature`;
  return t`Wreck ${name}, ${ownerWords(header, wreck.team)}`;
}

/**
 * Whether the page's match clock has the track's range, which is when the map
 * can draw from it. The card adopts the range in every mode, so the dock has the
 * track's range whichever mode is open.
 */
export function useAdoptedTrack(header: ReplayTrackHeader | null): boolean {
  const { range, adoptTrack } = useMatchClock();
  const firstFrame = header?.firstFrame;
  const lastFrame = header?.lastFrame;
  const framesPerSecond = header?.framesPerSecond;
  useLayoutEffect(
    () =>
      firstFrame === undefined ||
      lastFrame === undefined ||
      framesPerSecond === undefined
        ? undefined
        : adoptTrack({ firstFrame, lastFrame, framesPerSecond }),
    [adoptTrack, firstFrame, lastFrame, framesPerSecond],
  );
  return (
    range.source === "track" &&
    range.firstFrame === firstFrame &&
    range.lastFrame === lastFrame &&
    range.framesPerSecond === framesPerSecond
  );
}

/**
 * The Units mode of the replay's map card (#3807): every unit, projectile and
 * wreck where it was at one moment of the match, drawn from the recorded track
 * with no engine and none of the game's Lua.
 *
 * The time is the page's match clock, which keeps it in the address as
 * `?frame=`. A link opens at that frame, held inside the match. The address is
 * replaced, never added to, and only when playing stops or a seek ends. The
 * timeline dock moves the clock and this draws whatever the clock says.
 *
 * Keys act while focus is anywhere in the map, and in the dock, and nowhere
 * else. A text field, and a control that keeps a key for itself, keep it.
 */
export function ReplayMapUnits({
  handle,
  info,
  replayPath,
  adopted,
  mapName,
  minimapUrl,
  notInstalled,
  onPictureError,
  chosen,
  onChoose,
  box,
  onBox,
}: {
  handle: ReplayTrackHandle;
  /** Whose colours the teams wear: the chart's, from the replay's own match. */
  info: DemoInfo;
  replayPath: string | undefined;
  /** From {@link useAdoptedTrack}. Nothing is drawn before it is true. */
  adopted: boolean;
  mapName: string;
  minimapUrl: string | null;
  /** The picture is the hub's, for a map not installed here, so it is striped. */
  notInstalled?: boolean;
  /** For a hub picture that fails to load. */
  onPictureError?: () => void;
  /** The clicked unit, held by the card so the 3D mode can ring it too. */
  chosen: ChosenUnit | null;
  onChoose: (chosen: ChosenUnit | null) => void;
  /** The box drawn with Shift, held by the card so the 3D mode has it too. */
  box: WorldBox | null;
  onBox: (box: WorldBox | null) => void;
}) {
  const { clock } = useMatchClock();
  if (!adopted) return null;
  return (
    <UnitsView
      handle={handle}
      info={info}
      replayPath={replayPath}
      clock={clock}
      mapName={mapName}
      minimapUrl={minimapUrl}
      notInstalled={notInstalled}
      onPictureError={onPictureError}
      chosen={chosen}
      setChosen={onChoose}
      box={box}
      onBox={onBox}
    />
  );
}

/**
 * The canvas and what is said about it.
 *
 * Nothing here renders as time moves. The drawing loop draws on the canvas and
 * writes the counts into their line directly. React renders when the status
 * changes between ready, loading and unreadable, and when the unit that is
 * named changes, and at no other time.
 */
function UnitsView({
  handle,
  info,
  replayPath,
  clock,
  mapName,
  minimapUrl,
  notInstalled,
  onPictureError,
  chosen,
  setChosen,
  box,
  onBox,
}: {
  handle: ReplayTrackHandle;
  info: DemoInfo;
  replayPath: string | undefined;
  clock: ReplayClock;
  mapName: string;
  minimapUrl: string | null;
  notInstalled?: boolean;
  onPictureError?: () => void;
  chosen: ChosenUnit | null;
  setChosen: (chosen: ChosenUnit | null) => void;
  box: WorldBox | null;
  onBox: (box: WorldBox | null) => void;
}) {
  const { t: tr } = useLingui();
  const keys = useTimelineKeys();
  const { header } = handle;
  const [mapX, mapZ] = header.mapSize;
  const groundRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const countsRef = useRef<HTMLParagraphElement | null>(null);
  const nameRef = useRef<HTMLParagraphElement | null>(null);
  const viewRef = useRef<MapView | null>(null);
  const zoom = useMapZoom(groundRef, mapX / mapZ);
  useBattleZoom(zoom.zoomTo, mapX, mapZ);
  const boxSelect = useBoxSelect(groundRef, mapX, mapZ, zoom.view, box, onBox);
  // Read by the loop at each picture, so a pan draws without a new loop.
  const zoomRef = useRef(zoom.view);
  zoomRef.current = zoom.view;
  const [status, setStatus] = useState<MapViewStatus>({ kind: "ready" });
  const [pointed, setPointed] = useState<PickedUnit | null>(null);
  // The unit the arrow keys are on, while the picture's Tab stop has focus.
  const [keyed, setKeyed] = useState<PickedUnit | null>(null);
  // The wreck under the pointer, named when no unit is (#3967).
  const [wreck, setWreck] = useState<PickedWreck | null>(null);
  // Read by the loop after each picture, to place the wreck's name.
  const wreckRef = useRef(wreck);
  wreckRef.current = wreck;
  const life = useUnitLife(handle, chosen);
  // Read by the loop when it is made, and handed to it again as they change.
  const styles = useUnitMapStyles(info, replayPath, header.teams);
  const stylesRef = useRef(styles);
  stylesRef.current = styles;
  const [drawing, setDrawing] = useUnitDrawing();
  const loaded = useUnitMapIcons(info, header.unitDefs, drawing === "icons");
  const icons = drawing === "icons" ? loaded : null;
  const iconsRef = useRef(icons);
  iconsRef.current = icons;
  const [explosions, setExplosions] = useUnitMapExplosions();
  const explosionsRef = useRef(explosions);
  explosionsRef.current = explosions;
  const [statesOn, setStatesOn] = useUnitMapStates();
  const colours = useMemo(
    () => paramColours(header.unitParams),
    [header.unitParams],
  );
  const states = statesOn ? colours : null;
  const statesRef = useRef(states);
  statesRef.current = states;
  const [bars, setBars] = useUnitMapBars();
  const barsRef = useRef(bars);
  barsRef.current = bars;
  const [ringsOn, setRingsOn] = useUnitMapRings();
  const rings = useChosenRings(header, chosen, ringsOn);
  const ringsRef = useRef(rings);
  ringsRef.current = rings;
  const [shieldsOn, setShieldsOn] = useUnitMapShields();
  const [cloakOn, setCloakOn] = useUnitMapCloakRadius();
  const circles = useUnitCircles(header.unitTypes, shieldsOn, cloakOn);
  const circlesRef = useRef(circles);
  circlesRef.current = circles;
  const [drawingsOn, setDrawingsOn] = useUnitMapDrawings();
  const chat = useReplayChat(replayPath ?? "");
  const drawings = drawingsOn ? chat.drawings : null;
  const drawingsRef = useRef(drawings);
  drawingsRef.current = drawings;
  const [weaponLines, setWeaponLines] = useUnitMapTargetLines();
  const [builderLines, setBuilderLines] = useUnitMapBuilderLines();
  const chosenSerial = chosen?.serial ?? null;
  const targets = useMemo(
    () => ({
      weapons: weaponLines,
      builders: builderLines,
      selected: chosenSerial,
    }),
    [weaponLines, builderLines, chosenSerial],
  );
  const targetsRef = useRef(targets);
  targetsRef.current = targets;
  const viewAs = useViewAs(handle);
  const viewAsRef = useRef(viewAs);
  viewAsRef.current = viewAs;
  const layers = useMapLayerToggles(UNIT_MAP_LAYERS);
  const { on } = layers;
  // The map's size in world units, which a Zero-K file's areas are placed in.
  const extent = useMemo(() => ({ x: mapX, z: mapZ }), [mapX, mapZ]);
  const startAreas = useReplayStartAreas({
    info,
    extent: on.startBoxes ? extent : null,
  });
  const primary = usePrimaryPlayer();
  const meTeam = primary ? playerTeam(info, primary) : undefined;
  // Where each starting unit appeared, as the flat map's dots are placed (#5346).
  const { spawns, loading: spawnsLoading } = useSpawnedStarts(info, on.starts);
  // In the colour the chart gives each team, as the flat map's dots are.
  const dots = useMemo(() => {
    if (!on.starts || spawnsLoading) return [];
    const colours = new Map<number, string>();
    for (const [team, style] of styles) colours.set(team, style.fill);
    return startDots(
      info,
      { worldWidth: mapX, worldHeight: mapZ },
      colours,
      meTeam,
      new Map(),
      spawns,
    );
  }, [on.starts, spawnsLoading, spawns, info, styles, mapX, mapZ, meTeam]);

  useEffect(() => {
    const ground = groundRef.current;
    const canvas = canvasRef.current;
    if (!ground || !canvas) return;
    const ctx = canvas.getContext("2d");
    let pixelRatio = 1;

    const view = createMapView({
      handle,
      clock,
      teams: stylesRef.current,
      icons: iconsRef.current,
      explosions: explosionsRef.current,
      states: statesRef.current,
      bars: barsRef.current,
      rings: ringsRef.current,
      circles: circlesRef.current,
      drawings: drawingsRef.current,
      targets: targetsRef.current,
      viewAs: viewAsRef.current,
      surface: () => {
        if (!ctx || canvas.width === 0) return null;
        const { zoom: z, x, y } = zoomRef.current;
        const { across } = scales(zoomRef.current);
        return {
          ctx,
          view: {
            width: canvas.width,
            height: canvas.height,
            scale: (canvas.width * across) / mapX,
            pixelRatio,
            originX: x * mapX,
            originZ: y * mapZ,
            zoom: z,
          },
        };
      },
      env: {
        requestFrame: requestViewFrame,
        cancelFrame: cancelViewFrame,
      },
      onStatus: setStatus,
      onPainted: (_frame, counts) => {
        const pointedWreck = wreckRef.current;
        if (pointedWreck) {
          const spot = view.wreckSpot(pointedWreck.feature);
          // A wreck reclaimed or not yet made at this time is not named.
          if (!spot) setWreck(null);
          placeName(nameRef.current, canvasRef.current, spot);
        } else {
          placeName(nameRef.current, canvasRef.current, counts.ring);
        }
        if (!countsRef.current) return;
        countsRef.current.textContent = [
          plural(counts.units, { one: "# unit", other: "# units" }),
          plural(counts.projectiles, {
            one: "# projectile",
            other: "# projectiles",
          }),
          plural(counts.wrecks, { one: "# wreck", other: "# wrecks" }),
        ].join(", ");
      },
      // A unit that dies under the pointer lets go of the ring, and a chosen
      // one stays chosen so its card can say how it died.
      onHighlightLost: () => {
        setPointed(null);
        setKeyed(null);
      },
    });
    viewRef.current = view;
    if (import.meta.env.DEV) {
      // For measuring a draw from the Tauri MCP in a development build.
      (canvas as unknown as Record<string, unknown>).__replayMapView = {
        view,
        clock,
        handle,
      };
    }

    // The canvas has the screen's own pixels, so a mark's edge is sharp.
    const resize = () => {
      const box = ground.getBoundingClientRect();
      pixelRatio = window.devicePixelRatio || 1;
      const w = Math.round(box.width * pixelRatio);
      // A box with no height yet, as in a test, is drawn in the map's shape.
      const h =
        box.height > 0
          ? Math.round(box.height * pixelRatio)
          : Math.round((w * mapZ) / mapX);
      if (canvas.width === w && canvas.height === h) return;
      canvas.width = w;
      canvas.height = h;
      view.invalidate();
    };
    resize();
    const resized =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
    resized?.observe(ground);

    // It draws only while somebody can see it: the document is not hidden and
    // the canvas is not scrolled out of view.
    let onScreen = true;
    const seen = () => view.setShown(!document.hidden && onScreen);
    const watcher =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver((entries) => {
            const last = entries[entries.length - 1];
            if (!last) return;
            onScreen = last.isIntersecting;
            seen();
          });
    watcher?.observe(ground);
    document.addEventListener("visibilitychange", seen);
    seen();

    return () => {
      document.removeEventListener("visibilitychange", seen);
      watcher?.disconnect();
      resized?.disconnect();
      view.dispose();
      viewRef.current = null;
    };
  }, [handle, clock, mapX, mapZ]);

  useEffect(() => {
    viewRef.current?.setTeams(styles);
  }, [styles]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the loop reads the zoom from its ref, and this says it has changed
  useEffect(() => {
    viewRef.current?.invalidate();
  }, [zoom.view]);

  useEffect(() => {
    viewRef.current?.setIcons(icons);
  }, [icons]);

  useEffect(() => {
    viewRef.current?.setExplosions(explosions);
  }, [explosions]);

  useEffect(() => {
    viewRef.current?.setStates(states);
  }, [states]);

  useEffect(() => {
    viewRef.current?.setBars(bars);
  }, [bars]);

  useEffect(() => {
    viewRef.current?.setRings(rings);
  }, [rings]);

  useEffect(() => {
    viewRef.current?.setCircles(circles);
  }, [circles]);

  useEffect(() => {
    viewRef.current?.setDrawings(drawings);
  }, [drawings]);

  useEffect(() => {
    viewRef.current?.setTargets(targets);
  }, [targets]);

  useEffect(() => {
    viewRef.current?.setViewAs(viewAs);
  }, [viewAs]);

  // The ring goes round the unit the pointer or the arrow keys are on, or the
  // chosen one.
  const named = pointed ?? keyed ?? chosen;
  const wordsFor = (unit: PickedUnit) =>
    `${header.unitDefs[unit.def] ?? tr`unknown unit`}, ${ownerWords(header, unit.team)}`;
  useEffect(() => {
    viewRef.current?.setHighlight(named?.serial ?? null);
  }, [named?.serial]);
  // A picture places the wreck's name, so pointing at one asks for a picture.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the loop reads the wreck from its ref, and this says it has changed
  useEffect(() => {
    viewRef.current?.invalidate();
  }, [wreck?.feature]);

  const groundBox = flatMapBox({ width: mapX, height: mapZ });

  const unitAt = (event: { clientX: number; clientY: number }) => {
    const canvas = canvasRef.current;
    if (!canvas || !viewRef.current) return null;
    const box = canvas.getBoundingClientRect();
    if (box.width === 0) return null;
    const toCanvas = canvas.width / box.width;
    return viewRef.current.pick(
      (event.clientX - box.left) * toCanvas,
      (event.clientY - box.top) * toCanvas,
    );
  };

  const wreckAt = (event: { clientX: number; clientY: number }) => {
    const canvas = canvasRef.current;
    if (!canvas || !viewRef.current) return null;
    const box = canvas.getBoundingClientRect();
    if (box.width === 0) return null;
    const toCanvas = canvas.width / box.width;
    return viewRef.current.pickWreck(
      (event.clientX - box.left) * toCanvas,
      (event.clientY - box.top) * toCanvas,
    );
  };

  const moveTo = (direction: Direction) => {
    const view = zoom.view;
    const middle = toMap(view, 0.5, 0.5);
    const found = viewRef.current?.toward(named?.serial ?? null, direction, {
      x: middle.x * mapX,
      z: middle.y * mapZ,
    });
    if (!found) return;
    setPointed(null);
    setWreck(null);
    setKeyed(found);
    // A unit outside the zoomed view is brought to its middle.
    const at = toBox(view, found.x / mapX, found.z / mapZ);
    if (at.x >= 0 && at.x <= 1 && at.y >= 0 && at.y <= 1) return;
    const { across, down } = scales(view);
    zoom.zoomTo(() => ({
      ...view,
      x: found.x / mapX - 0.5 / across,
      y: found.z / mapZ - 0.5 / down,
    }));
  };

  return (
    <ReplayMapLayout
      map={
        // biome-ignore lint/a11y/useSemanticElements: a box that holds the map, which a fieldset would restyle.
        <div
          role="group"
          aria-label={tr`Recorded match`}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: where keyboard focus lands to use the timeline's keys on the map.
          tabIndex={0}
          onKeyDown={(event) => {
            if (event.key === "Escape" && boxSelect.box) {
              event.preventDefault();
              event.stopPropagation();
              boxSelect.clear();
              return;
            }
            // The box goes first, then a unit the arrow keys moved on to, then
            // the chosen unit.
            if (event.key === "Escape" && (keyed || chosen)) {
              event.preventDefault();
              event.stopPropagation();
              setKeyed(null);
              if (!keyed || keyed.serial === chosen?.serial) setChosen(null);
              return;
            }
            // The map's own zoom keys come first while focus is in it, and
            // the timeline has the rest.
            if (
              !event.defaultPrevented &&
              !ownedByTarget(event.target, event.key) &&
              zoom.onKey(event)
            ) {
              event.preventDefault();
              return;
            }
            keys?.onKeyDown(event);
          }}
          className="flex flex-col gap-1.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <div
            ref={groundRef}
            data-map-ground
            style={groundBox.style}
            className={cn(
              "relative w-full overflow-hidden rounded-md border border-border/50 bg-[#0d1117]",
              groundBox.className,
              zoom.groundClass,
            )}
          >
            {/* The whole map at the zoom, so the minimap is drawn from its
                own pixels and a dot keeps its size. */}
            <div
              data-map-layer
              className="absolute"
              style={layerStyle(zoom.view)}
            >
              {minimapUrl && (
                <img
                  src={minimapUrl}
                  alt={tr`Minimap of ${mapName}`}
                  draggable={false}
                  onError={onPictureError}
                  className={cn(
                    "absolute inset-0 size-full object-fill",
                    notInstalled && NOT_INSTALLED_PICTURE_CLASS,
                  )}
                />
              )}
              {minimapUrl && notInstalled && <NotInstalledStripes large />}
              {/* Under the canvas, so a box or a dot never hides a unit or
                  takes the pointer from it. */}
              {on.startBoxes && <StartAreas set={startAreas} named={false} />}
              <StartDotMarks dots={dots} />
              <BattleArea worldWidth={mapX} worldHeight={mapZ} />
              <SelectedBox
                box={boxSelect.box}
                worldWidth={mapX}
                worldHeight={mapZ}
              />
              <DeathMark
                life={life}
                matchLastFrame={header.lastFrame}
                worldWidth={mapX}
                worldHeight={mapZ}
              />
            </div>
            <canvas
              ref={canvasRef}
              data-layer="recorded-units"
              role="img"
              aria-label={tr`Units on ${mapName} at the chosen time`}
              className="absolute inset-0 size-full"
              onPointerMove={(event) => {
                setKeyed(null);
                const found = unitAt(event);
                setPointed((was) =>
                  was?.serial === found?.serial ? was : (found ?? null),
                );
                // A unit on top of a wreck is the one named.
                const under = found ? null : wreckAt(event);
                setWreck((was) =>
                  was?.feature === under?.feature ? was : under,
                );
              }}
              onPointerLeave={() => {
                setPointed(null);
                setWreck(null);
              }}
              onClick={(event) => {
                setKeyed(null);
                const found = unitAt(event);
                setChosen(found ? { ...found, frame: clock.frame } : null);
              }}
            />
            {/* The picture's Tab stop (#3966). The pointer goes through it, so
                a click still focuses the whole map, where Left and Right step
                the time. An application, so a screen reader hands it the arrow
                keys. */}
            <div
              role="application"
              aria-label={tr`Pick a unit with the arrow keys`}
              // biome-ignore lint/a11y/noNoninteractiveTabindex: where keyboard focus lands to move between units.
              tabIndex={0}
              className="pointer-events-none absolute inset-0 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onKeyDown={(event) => {
                // With a modifier held the key belongs to the timeline or the
                // browser.
                if (
                  event.shiftKey ||
                  event.ctrlKey ||
                  event.metaKey ||
                  event.altKey
                ) {
                  return;
                }
                const direction = ARROWS[event.key];
                if (direction) {
                  event.preventDefault();
                  moveTo(direction);
                  return;
                }
                const unit = pointed ?? keyed;
                if (event.key === "Enter" && unit) {
                  event.preventDefault();
                  setChosen({ ...unit, frame: clock.frame });
                }
              }}
              onBlur={() => setKeyed(null)}
            />
            {/* Above the ringed unit, placed after each picture so it follows
                the unit as it moves. Hidden until it has been placed. */}
            <p
              ref={nameRef}
              data-testid="recorded-unit-name"
              style={{ visibility: "hidden" }}
              className="pointer-events-none absolute left-0 top-0 max-w-[80%] rounded-md border border-border bg-popover px-2 py-1 text-xs font-medium text-popover-foreground shadow-md empty:hidden"
            >
              {pointed
                ? wordsFor(pointed)
                : wreck
                  ? wreckWords(header, wreck)
                  : named
                    ? wordsFor(named)
                    : ""}
            </p>
            {/* The name above is hidden until it is placed, which a screen
                reader does not hear, so the keys' unit is said here. */}
            <p aria-live="polite" className="sr-only">
              {keyed ? wordsFor(keyed) : ""}
            </p>
            {status.kind === "loading" && (
              <span
                role="status"
                aria-label={tr`Loading this part of the match`}
                className="pointer-events-none absolute right-1.5 top-1.5 rounded bg-black/70 p-1 text-white"
              >
                <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
              </span>
            )}
            {status.kind === "fault" && (
              <div
                role="alert"
                className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-0.5 bg-black/80 px-2 py-1.5 text-xs text-white"
              >
                <span>
                  <Trans>
                    This part of the match cannot be read from the track.
                  </Trans>
                </span>
                <span className="text-white/70">
                  {capital(status.error.message)}.
                </span>
              </div>
            )}
            <MapZoomButtons zoom={zoom} />
          </div>
          {!minimapUrl && (
            <p className="text-xs text-muted-foreground">
              <Trans>
                A picture of this map is not available, so the match is drawn on
                plain ground.
              </Trans>
            </p>
          )}
        </div>
      }
      rail={
        <>
          <MapHelp about={tr`About the recorded match`}>
            <Legend
              boxes={on.startBoxes && startAreas.areas.length > 0}
              dots={dots.length > 0}
              drawing={drawing}
            />
          </MapHelp>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            spacing={1}
            aria-label={tr`Unit drawing`}
            className="w-full flex-wrap items-stretch @xl:flex-col @xl:flex-nowrap"
            value={drawing}
            onValueChange={(next) => {
              if (next) setDrawing(next as UnitDrawing);
            }}
          >
            <RailSwitch value="icons">
              <Trans>Icons</Trans>
            </RailSwitch>
            <RailSwitch value="footprints">
              <Trans>Footprints</Trans>
            </RailSwitch>
          </ToggleGroup>
          <ViewAsChoice handle={handle} />
          <ToggleGroup
            type="multiple"
            variant="outline"
            size="sm"
            spacing={1}
            aria-label={tr`Marks on the unit map`}
            className="w-full flex-wrap items-stretch @xl:flex-col @xl:flex-nowrap"
            value={[
              ...(explosions ? ["explosions"] : []),
              ...(statesOn ? ["states"] : []),
              ...(bars ? ["bars"] : []),
              ...(ringsOn ? ["rings"] : []),
              ...(shieldsOn ? ["shields"] : []),
              ...(cloakOn ? ["cloak"] : []),
              ...(drawingsOn ? ["drawings"] : []),
              ...(weaponLines ? ["targets"] : []),
              ...(builderLines ? ["builders"] : []),
            ]}
            onValueChange={(picked) => {
              setExplosions(picked.includes("explosions"));
              setStatesOn(picked.includes("states"));
              setBars(picked.includes("bars"));
              setRingsOn(picked.includes("rings"));
              setShieldsOn(picked.includes("shields"));
              setCloakOn(picked.includes("cloak"));
              setDrawingsOn(picked.includes("drawings"));
              setWeaponLines(picked.includes("targets"));
              setBuilderLines(picked.includes("builders"));
            }}
          >
            <RailSwitch value="explosions">
              <Trans>Explosions</Trans>
            </RailSwitch>
            <RailSwitch value="states">
              <Trans>States</Trans>
            </RailSwitch>
            <RailSwitch value="bars">
              <Trans>Bars</Trans>
            </RailSwitch>
            <RailSwitch value="rings">
              <Trans context="ranges on a map">Rings</Trans>
            </RailSwitch>
            <RailSwitch value="shields">
              <Trans>Shields</Trans>
            </RailSwitch>
            <RailSwitch value="cloak">
              <Trans>Cloak radius</Trans>
            </RailSwitch>
            <RailSwitch value="drawings">
              <Trans>Drawings</Trans>
            </RailSwitch>
            <RailSwitch value="targets">
              <Trans>Targets</Trans>
            </RailSwitch>
            <RailSwitch value="builders">
              <Trans>Builder work</Trans>
            </RailSwitch>
          </ToggleGroup>
          {statesOn && <StateKey names={header.unitParams} colours={colours} />}
          <RingKey rings={rings} />
          {layers.layersShown ? (
            <div data-map-controls className="flex flex-col gap-3">
              <LayerSwitches layers={layers} only={UNIT_MAP_LAYERS} />
            </div>
          ) : (
            on.startBoxes &&
            startAreas.areas.length > 0 && (
              <p className="text-xs text-muted-foreground">
                <Trans>Start boxes per team.</Trans>
              </p>
            )
          )}
          <p
            ref={countsRef}
            className="min-h-4 text-xs text-muted-foreground tabular-nums"
          />
          {chosen && (
            <SelectedUnitCard
              key={chosen.serial}
              handle={handle}
              info={info}
              chosen={chosen}
              life={life}
              owner={(team) => ownerWords(header, team)}
              onClear={() => setChosen(null)}
            />
          )}
          <BoxCountPanel
            handle={handle}
            info={info}
            box={boxSelect.box}
            styles={styles}
            onClear={boxSelect.clear}
          />
          <TeamKey header={header} styles={styles} />
        </>
      }
    />
  );
}
