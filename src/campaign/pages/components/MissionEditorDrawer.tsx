import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input, useDrawer } from "@picoframe/frame";
import { open } from "@tauri-apps/plugin-dialog";
import { ChevronRight, Image, Plus, Trash2, Undo2, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { OptionSelect } from "@/components/OptionSelect";
import { ReleaseField } from "@/components/ReleaseField";
import { type SaveState, SaveStatus } from "@/components/SaveStatus";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useGameUnits } from "@/content/useGameUnits";
import { describeError } from "@/i18n/uiError";
import { formatFixed } from "@/lib/format";
import type { Scenario } from "@/scenario/model";
import {
  UnitGameProvider,
  UnitPickerButton,
} from "../../../content/pages/components/UnitPicker";
import {
  IMAGE_EXTS,
  mediaKind,
  refIsVideo,
  VIDEO_EXTS,
} from "../../../lib/assetUrl";
import { campaignImageImport, campaignMediaImport } from "../../bindings";
import { captionsWillNotShow, layoutFallsBack } from "../../briefing";
import { saveFailure, useCampaignDocument } from "../../campaignDocuments";
import { withLocation } from "../../map/change";
import { campaignLocations } from "../../map/locations";
import { useCampaignMap } from "../../map/useCampaignMap";
import { scenarioAttachment } from "../../missionScenario";
import type {
  BriefingLine,
  Campaign,
  CampaignMission,
  CampaignUnit,
  CastMember,
  MapPreviewConfig,
  UnitPreviewConfig,
} from "../../model";
import {
  SLOT_SOURCE_OPTIONS,
  type SlotConfigs,
  slotSourceValue,
  sourceToSlot,
} from "../../slots";
import { ArchiveMediaImportButton } from "./ArchiveMediaImportButton";
import { CampaignImage, CampaignImageField } from "./CampaignImage";
import {
  CUE_DEFAULTS,
  DECORATIVE_DEFAULTS,
  PlaybackTuning,
} from "./MediaPlayer";
import { MissionBriefingSettings } from "./MissionBriefingSettings";
import { MissionFacts, MissionSetup } from "./MissionFacts";
import {
  MissionMapBackground,
  MissionMapSideGraphic,
} from "./MissionMapPreview";
import { MissionAvField } from "./MissionMediaFields";
import { MissionScenarioField } from "./MissionScenarioField";
import {
  MissionUnitBackground,
  MissionUnitSideGraphic,
} from "./MissionUnitPreview";
import {
  contentSummary,
  presentationSummary,
  rulesSummary,
  scenarioSummary,
  useMissionGroups,
} from "./missionEditorGroups";
import { PanoramaScroller } from "./PanoramaScroller";
import { ScriptEditor } from "./ScriptEditor";
import { LayoutFallbackBadge, UntimedScriptBadge } from "./ScriptWarningBadges";
import { StaleScenarioBadge } from "./StaleScenarioBadge";
import { UnitRestrictions } from "./UnitRestrictions";
import { useMissionUnit } from "./useMissionUnit";

/** A one-line source picker for a panorama or side-graphic slot. */
function SlotSourceSelect({
  value,
  onValueChange,
  emptyLabel,
}: {
  value: string;
  onValueChange: (value: string) => void;
  /** What the image source is called when the slot shows something else. */
  emptyLabel?: string;
}) {
  return (
    <Select value={value} onValueChange={onValueChange}>
      <SelectTrigger size="sm" className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {SLOT_SOURCE_OPTIONS.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.value === "image" ? (emptyLabel ?? o.label) : o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** A select value cannot be empty, and a location id can be any word. */
const NOT_PLACED = "none";

/** The mission's place on the campaign's map, picked from a list by name. */
function LocationField({
  locations,
  location,
  onChange,
}: {
  /** Null while the map is being read. */
  locations: Map<string, string> | null;
  location: string | undefined;
  onChange: (location: string | undefined) => void;
}) {
  const { t } = useLingui();
  const sorted = [...(locations ?? [])].sort(([, a], [, b]) =>
    a.localeCompare(b),
  );
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="mission-location" className="text-sm font-medium">
        <Trans>Location</Trans>
      </Label>
      <OptionSelect
        id="mission-location"
        disabled={!locations}
        value={
          location !== undefined && locations?.has(location)
            ? `at:${location}`
            : NOT_PLACED
        }
        onValueChange={(v) =>
          onChange(v === NOT_PLACED ? undefined : v.slice("at:".length))
        }
        options={[
          { value: NOT_PLACED, label: t`Not placed` },
          ...sorted.map(([id, name]) => ({ value: `at:${id}`, label: name })),
        ]}
      />
    </div>
  );
}

/** Speed and direction for a spinning slot, which the map and the unit share. */
function SpinControls({
  spinSpeed,
  onChange,
}: {
  spinSpeed: number | undefined;
  onChange: (spinSpeed: number) => void;
}) {
  const { t } = useLingui();
  const spin = spinSpeed ?? 1;
  const magnitude = Math.abs(spin);
  const reversed = spin < 0;
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium">
            <Trans>Spin speed</Trans>
          </span>
          <span className="font-mono text-muted-foreground">
            {formatFixed(magnitude, 2)}×
          </span>
        </div>
        <Slider
          min={0.25}
          max={4}
          step={0.25}
          value={[magnitude]}
          onValueChange={([v]) => onChange(reversed ? -v : v)}
          aria-label={t`Spin speed`}
        />
      </div>
      {/* biome-ignore lint/a11y/noLabelWithoutControl: wraps the <Switch> control (implicit label association) */}
      <label className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium">
          <Trans>Reverse spin</Trans>
        </span>
        <Switch
          checked={reversed}
          onCheckedChange={(v) => onChange((v ? -1 : 1) * magnitude)}
        />
      </label>
    </>
  );
}

/** Spin-speed + water tuning shown when a slot renders the map preview. */
function MapPreviewTuning({
  config,
  onChange,
}: {
  config: MapPreviewConfig;
  onChange: (config: MapPreviewConfig) => void;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-md border border-border/50 bg-muted/20 p-3">
      <SpinControls
        spinSpeed={config.spinSpeed}
        onChange={(spinSpeed) => onChange({ ...config, spinSpeed })}
      />
      {/* biome-ignore lint/a11y/noLabelWithoutControl: wraps the <Switch> control (implicit label association) */}
      <label className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium">
          <Trans>Water</Trans>
        </span>
        <Switch
          checked={config.water ?? true}
          onCheckedChange={(v) => onChange({ ...config, water: v })}
        />
      </label>
    </div>
  );
}

/**
 * Everything the unit source needs in one block: which of the mission's game's
 * units to show, how fast it turns, and a live preview of the slot it will fill.
 *
 * The picker is the scenario editor's, against the mission's own
 * `snapshot.gameName`, so a mission can only ever name a unit from the game it
 * launches. An install that cannot draw the chosen unit says so here, because
 * the briefing will quietly fall back to the slot's image and the author is the
 * only one who can act on it.
 */
function UnitSlotEditor({
  gameName,
  variant,
  config,
  onChange,
}: {
  gameName: string;
  variant: "background" | "side";
  config: UnitPreviewConfig;
  onChange: (config: UnitPreviewConfig) => void;
}) {
  const { t } = useLingui();
  const { units, loading, gameMissing } = useGameUnits(gameName);
  const unit = useMissionUnit(gameName, config);
  const unitDef = config.unitDef;

  return (
    <UnitGameProvider gameName={gameName}>
      <div className="flex flex-col gap-3 rounded-md border border-border/50 bg-muted/20 p-3">
        <UnitPickerButton
          units={units}
          value={config.unitDef}
          onValueChange={(unitDef) => onChange({ ...config, unitDef })}
          loading={loading}
          placeholder={t`Pick a unit`}
          size="sm"
        />
        <SpinControls
          spinSpeed={config.spinSpeed}
          onChange={(spinSpeed) => onChange({ ...config, spinSpeed })}
        />
      </div>
      {gameMissing ? (
        <p className="text-xs text-muted-foreground">
          <Trans>
            {gameName} is not installed here, so its units can't be listed.
          </Trans>
        </p>
      ) : unit.unavailable ? (
        <p className="text-xs text-muted-foreground">
          <Trans>
            {gameName} has no model for "{unitDef}". The briefing will show this
            slot's image instead.
          </Trans>
        </p>
      ) : (
        config.unitDef !== "" && (
          <PreviewBox>
            {variant === "background" ? (
              <MissionUnitBackground model={unit.model} config={config} />
            ) : (
              <MissionUnitSideGraphic model={unit.model} config={config} />
            )}
          </PreviewBox>
        )
      )}
    </UnitGameProvider>
  );
}

/**
 * The mission as it is stored: a title that is never blank.
 *
 * An objective row is kept exactly as typed, blank or not (issue #2264). The
 * list used to strip any blank row on save, a second, unstated removal rule
 * alongside the row's own "Remove objective" button. Two rules for the one
 * outcome meant a row blanked out as a placeholder vanished with nothing
 * having said it would. The button is the one rule now, and it is the one an
 * author can see.
 */
function stored(mission: CampaignMission): CampaignMission {
  return {
    ...mission,
    title: mission.title.trim() || "Untitled mission",
    objectives: mission.objectives.map((o) => o.trim()),
  };
}

/**
 * Whether writing `a` would leave anything on disk that writing `b` did not.
 *
 * The stored shape rather than the raw one, so a title somebody put a space
 * on the end of, or an objective with trailing whitespace, is not a change
 * waiting to be saved.
 */
function changed(a: CampaignMission, b: CampaignMission): boolean {
  return a !== b && JSON.stringify(stored(a)) !== JSON.stringify(stored(b));
}

/**
 * Put the mission back the way it was when the drawer opened.
 *
 * Everything else in here saves as it is typed, so this is the one action that
 * takes work away, and it asks first, through the same popover the mission
 * row's own Remove uses. It says how far back it goes, because "revert" on a
 * drawer that has been open for ten minutes could mean almost anything.
 */
function RevertButton({
  disabled,
  onRevert,
}: {
  disabled: boolean;
  onRevert: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="gap-1.5"
          disabled={disabled}
        >
          <Undo2 className="size-4" /> <Trans>Revert</Trans>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-72 flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-medium">
            <Trans>Undo every change?</Trans>
          </h3>
          <p className="text-xs text-muted-foreground">
            <Trans>
              This puts the mission back the way it was when you opened it, and
              saves that. Anything imported since goes off disk with it.
            </Trans>
          </p>
        </div>
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setOpen(false)}
          >
            <Trans>Keep editing</Trans>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="destructive"
            onClick={() => {
              setOpen(false);
              onRevert();
            }}
          >
            <Trans>Revert</Trans>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** A framed, fixed-height box for an in-editor live 3D preview. */
function PreviewBox({ children }: { children: ReactNode }) {
  return (
    <div className="h-48 overflow-hidden rounded-md border border-border/50 bg-gradient-to-br from-slate-900 to-slate-950">
      {children}
    </div>
  );
}

/**
 * One of the drawer's four groups: a heading that opens and shuts it, what it
 * is holding said beside that heading, and the fields themselves.
 *
 * The same disclosure the campaign page puts its own art pickers behind, so a
 * heading with a chevron and a summary already means one thing in this editor.
 * The heading sits a size above the field labels inside it, which is the other
 * half of the fix: every header in here used to be the same size, so the spin
 * speed of a background preview read as loudly as the mission's title.
 *
 * Shut takes the fields out of the tree rather than hiding them, which is what
 * makes shutting them worth anything. The scenario field, the media importers
 * and the unit picker each mount a unitsync scan, and a cold archive cache
 * makes that scan cost about 23 seconds before the drawer will paint (issue
 * #2265). Three of the four groups start shut, so opening a mission to fix a
 * typo asks the engine for nothing.
 *
 * A summary is one line of text, which is right for "what is in here" and wrong
 * for "something in here is not as you left it". The marker beside it is for
 * the second kind: a badge with its own colour, which reads as a warning at a
 * glance rather than as one more clause to parse (issue #2392).
 */
function Group({
  title,
  summary,
  marker,
  open,
  onOpenChange,
  children,
}: {
  title: string;
  summary: string;
  /** Shown after the summary, and kept from shrinking when it truncates. */
  marker?: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <Collapsible
      open={open}
      onOpenChange={onOpenChange}
      className="flex flex-col gap-3"
    >
      <h3 className="text-base font-semibold">
        <CollapsibleTrigger className="group flex w-full items-center gap-2 rounded-md py-1 text-left hover:text-foreground/80">
          <ChevronRight className="size-4 shrink-0 transition-transform group-data-[state=open]:rotate-90" />
          {title}
          <span className="truncate text-xs font-normal text-muted-foreground">
            {summary}
          </span>
          {marker && <span className="shrink-0 font-normal">{marker}</span>}
        </CollapsibleTrigger>
      </h3>
      <CollapsibleContent className="flex flex-col gap-5 border-l border-border/50 pl-4">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * Drawer body for editing one campaign mission. Saves as you go, the way the
 * page it sits on does (issue #2260).
 *
 * It used to hold the edit in local state and commit it on Apply, which meant
 * Cancel, Escape and a click on the backdrop each threw away everything typed
 * without saying so. The page behind autosaves, so nothing about the drawer
 * told an author that clicking outside it deletes a briefing they spent ten
 * minutes on.
 *
 * Now every change goes to disk through `onSave`, which persists the whole
 * campaign. A control writes as it is changed. A text box writes on blur, the
 * same as the campaign title and description behind it. Closing is just
 * closing, and the one way back is Revert, which is a button that asks first
 * rather than a click landing anywhere outside the panel.
 *
 * That takes the media bookkeeping with it. Picking a file imports it there and
 * then, because the plugin needs a real file before anything can play it, and
 * the drawer used to have to delete those itself: the page's diff works from
 * the stored document, which had never named an import Apply had not committed
 * yet (issues #2210 and #2231). Saving on change closes that gap. The stored
 * document names an import the moment it is made, so replacing one, emptying
 * the slot, or reverting the lot all go through the campaign's owner,
 * which deletes what the document stops naming once the write has landed. The
 * files the mission named when the drawer opened are the exception. Revert can
 * put them back, so `onHold` keeps them until the drawer closes (issue #6716).
 * Deleting only after the write is the part the drawer could never do, and it
 * is what keeps a refused save from leaving the stored mission pointing at a
 * file that has already gone (issue #2232).
 */
export function MissionEditorDrawer({
  campaignId,
  mission: initial,
  scenarios = [],
  builtUnits,
  campaign: openedWith,
  onSave,
  onSaveCast,
  onHold,
  onImport,
}: {
  campaignId: string;
  mission: CampaignMission;
  /** The campaign's units from the unit builder, which the restrictions list. */
  builtUnits?: CampaignUnit[];
  /** The mission's campaign, for the map its location is on. */
  campaign?: Campaign;
  /**
   * Every scenario stored here, as the page that opened this drawer already
   * had them (issue #2392). Only the Scenario heading's "Out of date" marker
   * reads them, and only against the mission's own attached copy.
   *
   * Handed in rather than read here on purpose. Reading them means the content
   * scan, which is what the shut groups exist to avoid paying for on open
   * (issue #2265), and the campaign page has already paid it for its own
   * mission rows. Left out, the marker is simply absent, which is what the
   * drawer said before there was one.
   */
  scenarios?: Scenario[];
  /** Store this mission, as part of the whole campaign. Called on every change. */
  onSave: (mission: CampaignMission) => Promise<void>;
  /**
   * Store this mission and add `added` to the campaign's cast, in one write.
   * A caption import can name speakers the cast lacks, and a line must never
   * be stored naming a speaker the campaign does not have (issue #6273). Until
   * the write lands, every write of the mission goes through this, so a retry
   * carries the new members too. Without it the members are not stored.
   */
  onSaveCast?: (mission: CampaignMission, added: CastMember[]) => Promise<void>;
  /**
   * Keep the media files `mission` names, because Revert can put them back.
   * Returns what lets them go, called when the drawer closes or is given
   * another mission. `take` puts an import into the mission on screen, for one
   * that was started in a drawer that has closed since (issue #7018).
   */
  onHold?: (
    mission: CampaignMission,
    take: (change: Partial<CampaignMission>, added: CastMember[]) => void,
  ) => () => void;
  /**
   * Store what an import brought for a mission this drawer no longer has on
   * screen. Only the change, because the mission may have been edited since.
   */
  onImport?: (
    missionId: string,
    change: Partial<CampaignMission>,
    added: CastMember[],
  ) => void;
}) {
  const { t } = useLingui();
  const drawer = useDrawer();
  const [groups, setGroup] = useMissionGroups();
  const [mission, setMission] = useState<CampaignMission>(initial);
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const [error, setError] = useState<string | null>(null);
  // As it is now, because the drawer can outlive a change made elsewhere.
  const campaign = useCampaignDocument(campaignId)?.campaign ?? openedWith;
  const map = useCampaignMap(campaign ?? null);
  const locations = campaign ? campaignLocations(campaign, map) : null;
  // The mission this was last seeded from, the mission as it stands, and the
  // last one handed to `onSave`. Refs because the closing write below must run
  // on unmount alone: as dependencies they would re-run it mid-edit.
  const opened = useRef<CampaignMission>(initial);
  const latest = useRef<CampaignMission>(initial);
  const handed = useRef<CampaignMission>(initial);
  const write = useRef(onSave);
  write.current = onSave;
  const importLate = useRef(onImport);
  importLate.current = onImport;
  // Whether the drawer has gone, for an import that ends after it.
  const closed = useRef(false);
  const writeCast = useRef(onSaveCast);
  writeCast.current = onSaveCast;
  // Speakers a caption import added, whose write has not landed. The cast the
  // script editors list is the campaign's and these.
  const [addedCast, setAddedCast] = useState<CastMember[]>([]);
  const owedCast = useRef<CastMember[]>([]);
  const cast = [
    ...(campaign?.cast ?? []),
    ...addedCast.filter((a) => !campaign?.cast?.some((c) => c.id === a.id)),
  ];
  // The two previews' media elements, for Use current time.
  const voiceoverEl = useRef<HTMLMediaElement | null>(null);
  const cutsceneEl = useRef<HTMLMediaElement | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const mediaExample = "![](images/art.jpg)";

  // The panel outlives its own close: it goes when the slide-out animation
  // ends, so opening a second mission before that lands hands a new mission to
  // this same component, which is still holding the last one in state. The
  // drawer then shows the wrong mission, and now that it saves as it goes it
  // would write that one's fields over the one on screen. So state is seeded
  // again whenever the mission handed in is a different object.
  const reseeded = opened.current !== initial;
  if (reseeded) {
    opened.current = initial;
    handed.current = initial;
    setMission(initial);
    setSave({ kind: "idle" });
    setError(null);
  }
  // This render still holds the mission being replaced, and React throws it
  // away and renders again. Nothing written on the way out may read it.
  latest.current = reseeded ? initial : mission;

  /** Hand the mission to the page, with any speakers still owed to the cast. */
  const send = async (m: CampaignMission) => {
    const owed = owedCast.current;
    if (owed.length > 0 && writeCast.current) {
      await writeCast.current(stored(m), owed);
      owedCast.current = owedCast.current.filter((c) => !owed.includes(c));
    } else {
      await write.current(stored(m));
    }
  };

  // For the closing write, whose effect cannot list `send` as a dependency.
  const sending = useRef(send);
  sending.current = send;

  /** Write the mission, and say where that write got to. */
  const persist = async (next: CampaignMission) => {
    handed.current = next;
    setSave({ kind: "saving" });
    try {
      await send(next);
      // The campaign's owner keeps a refused change rather than throwing.
      const refused = saveFailure(campaignId);
      if (refused !== undefined) throw new Error(refused);
      setError(null);
      setSave({ kind: "saved", at: new Date() });
    } catch (e) {
      setError(describeError(e));
      setSave({ kind: "failed" });
    }
  };

  /** Put a mission on screen, and make it the one the next change builds on. */
  const show = (next: CampaignMission) => {
    latest.current = next;
    setMission(next);
  };

  /** Show a whole mission and write it. */
  const replace = (next: CampaignMission) => {
    show(next);
    void persist(next);
  };

  /** Change the mission and write it. Every control that is not a text box
   *  comes through here: a switch, a slider or a picked file is finished the
   *  moment it changes, so there is nothing to wait for.
   *
   *  Built from the mission as it is now. An import calls this from the render
   *  it was started in, and the author may have typed since (issue #6779).
   *  When its mission has left the screen by then, the page stores it. */
  const patch = (p: Partial<CampaignMission>, added: CastMember[] = []) => {
    if (closed.current || opened.current.id !== initial.id) {
      importLate.current?.(initial.id, p, added);
      return;
    }
    if (added.length > 0) {
      setAddedCast((a) => [...a, ...added]);
      owedCast.current = [...owedCast.current, ...added];
    }
    replace({ ...latest.current, ...p });
  };

  /** Change the mission without writing it, for a text box mid-sentence. What
   *  is on screen is then ahead of what is on disk, and the indicator says so
   *  until the box loses focus. */
  const edit = (p: Partial<CampaignMission>) => {
    show({ ...latest.current, ...p });
    setSave({ kind: "unsaved" });
  };

  /** Write what a text box holds, unless the last write already carried it. */
  const persistTyped = () => {
    if (!changed(latest.current, handed.current)) return;
    void persist(latest.current);
  };
  const typed = useRef(persistTyped);
  typed.current = persistTyped;

  // Escape and a press outside the panel both close the drawer over a text box
  // that still has focus, so the blur that would have written it never comes.
  // Both are caught before Radix acts on them: Escape on the way down through
  // the panel, which is ahead of the document listener Radix closes from, and
  // an outside press in the capture phase, which is ahead of everything.
  //
  // Waiting for the unmount instead does not work. The panel is still on
  // screen while it slides out, and a reload or a second drawer opened in that
  // window takes the write with it.
  useEffect(() => {
    const root = panel.current;
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && root?.contains(e.target)) return;
      typed.current();
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, []);

  // The last resort, for a close that never went through either of those: the
  // page navigated away, or the drawer was closed from code. Empty deps and
  // read through refs, because a cleanup that re-ran on a dependency change
  // would write on every keystroke. StrictMode runs it once on mount too,
  // which the "already written" check makes a no-op.
  useEffect(
    () => () => {
      if (!changed(latest.current, handed.current)) return;
      handed.current = latest.current;
      void sending.current(latest.current);
    },
    [],
  );

  // After the closing write's effect, because cleanups run in order and that
  // write has to be asked for before the files are let go.
  const hold = useRef(onHold);
  hold.current = onHold;
  const take = useRef(patch);
  take.current = patch;
  useEffect(
    () =>
      hold.current?.(initial, (change, added) => take.current(change, added)),
    [initial],
  );
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);

  // Each slot's two 3D configs, as `slots.ts` reasons about them. Writing the
  // pair back together is what keeps a slot from holding two sources at once.
  const panoramaSlot: SlotConfigs = {
    map: mission.panoramaMap,
    unit: mission.panoramaUnit,
  };
  const sideGraphicSlot: SlotConfigs = {
    map: mission.sideGraphicMap,
    unit: mission.sideGraphicUnit,
  };
  const patchSlot = (
    slot: "panorama" | "sideGraphic",
    source: string,
    prev: SlotConfigs,
  ) => {
    const next = sourceToSlot(source, prev);
    patch(
      slot === "panorama"
        ? { panoramaMap: next.map, panoramaUnit: next.unit }
        : { sideGraphicMap: next.map, sideGraphicUnit: next.unit },
    );
  };

  const pickImage = async () => {
    setError(null);
    try {
      const src = await open({
        title: t`Choose panorama image or video`,
        multiple: false,
        filters: [
          {
            name: t`Image or video`,
            extensions: [...IMAGE_EXTS, ...VIDEO_EXTS],
          },
        ],
      });
      if (typeof src !== "string") return;
      // A video backdrop is copied verbatim, an image is re-encoded and
      // downscaled.
      const { file } =
        mediaKind(src) === "video"
          ? await campaignMediaImport({ campaignId, srcPath: src })
          : await campaignImageImport({ campaignId, srcPath: src });
      patch({ panorama: { kind: "file", file } });
    } catch (e) {
      setError(describeError(e));
    }
  };

  const place = (location: string | undefined) =>
    replace(withLocation(latest.current, location));

  // With no image of its own, the briefing shows the campaign's map at the
  // mission's location.
  const mapBackdrop =
    !mission.panorama &&
    mission.location !== undefined &&
    locations?.has(mission.location);

  const removeImage = () => patch({ panorama: undefined });

  const importPanoramaFromArchive = (file: string) =>
    patch({ panorama: { kind: "file", file } });

  const setObjective = (i: number, value: string) =>
    edit({
      objectives: mission.objectives.map((o, j) => (j === i ? value : o)),
    });
  const addObjective = () => patch({ objectives: [...mission.objectives, ""] });
  const removeObjective = (i: number) =>
    patch({ objectives: mission.objectives.filter((_, j) => j !== i) });

  // A script with no line is no script, so the field leaves the document. A
  // line with no text is a line, and stays until its Remove button is pressed.
  const scriptChange = (
    key: "script" | "cutsceneScript",
    lines: BriefingLine[],
  ): Partial<CampaignMission> => ({
    [key]: lines.length > 0 ? lines : undefined,
  });

  /** Replace a script with the lines of an imported caption file. The speakers
   *  it adds go to the page with the mission, in one write. */
  const importScript = (
    key: "script" | "cutsceneScript",
    lines: BriefingLine[],
    added: CastMember[],
  ) => {
    patch(scriptChange(key, lines), added);
  };

  const revert = () => replace(initial);

  return (
    <div
      ref={panel}
      className="flex flex-col gap-5"
      onKeyDownCapture={(e) => {
        if (e.key === "Escape") persistTyped();
      }}
    >
      {/* The contract, said once at the top, because the drawer used to have an
          Apply button and an author who learnt that one is owed the news. The
          indicator beside it is the page's own. */}
      {/* Stuck a hair above the scrollport rather than at it, because that box
          carries a padding of its own and content would otherwise show through
          the gap above this bar. */}
      <div className="sticky -top-1 z-10 -mx-1 -mt-1 flex flex-col gap-1.5 bg-background px-1 pb-2 pt-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            <Trans>Changes save as you make them.</Trans>
          </p>
          <SaveStatus kept state={save} onRetry={() => void persist(mission)} />
        </div>
        {/* The mission row's own two lines, kept on screen whatever is shut
            below (issue #2261). Three of the four groups start collapsed, and
            the two facts that decide whether the mission can be played at all
            - the game and the map - live in one of them. This is the same
            summary the campaign page draws on the row this drawer was opened
            from, so the answer does not change on the way in. */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/50 pt-1.5">
          <MissionSetup mission={mission} />
          <MissionFacts mission={mission} />
        </div>
      </div>

      {error && (
        <Alert variant="destructive" className="p-2">
          <AlertDescription className="text-destructive">
            {error}
          </AlertDescription>
        </Alert>
      )}

      <Group
        title={t`Content`}
        summary={contentSummary(mission)}
        open={groups.content}
        onOpenChange={(o) => setGroup("content", o)}
      >
        <ReleaseField
          release={mission.release}
          onChange={(release) => patch({ release })}
        />

        <div className="flex flex-col gap-2">
          <Label htmlFor="mission-title" className="text-sm font-medium">
            <Trans>Title</Trans>
          </Label>
          <Input
            id="mission-title"
            value={mission.title}
            onChange={(e) => edit({ title: e.target.value })}
            onBlur={persistTyped}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="mission-subtitle" className="text-sm font-medium">
            <Trans>Subtitle</Trans>
          </Label>
          <Input
            id="mission-subtitle"
            value={mission.subtitle ?? ""}
            placeholder={t`Location line shown under the title`}
            onChange={(e) => edit({ subtitle: e.target.value || undefined })}
            onBlur={persistTyped}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
        </div>

        {campaign?.map && (
          <LocationField
            locations={locations}
            location={mission.location}
            onChange={place}
          />
        )}

        <div className="flex flex-col gap-2">
          <Label htmlFor="mission-briefing" className="text-sm font-medium">
            <Trans>Briefing</Trans>
          </Label>
          <p className="text-xs text-muted-foreground">
            <Trans>
              Markdown supported. Embed bundled media with{" "}
              <code className="font-mono">{mediaExample}</code> — image, audio
              or video by file extension.
            </Trans>
          </p>
          <Textarea
            id="mission-briefing"
            value={mission.briefing}
            className="min-h-28"
            onChange={(e) => edit({ briefing: e.target.value })}
            onBlur={persistTyped}
          />
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">
            <Trans>Objectives</Trans>
          </span>
          <ul className="flex flex-col gap-1.5">
            {mission.objectives.map((o, i) => {
              const position = i + 1;
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: objectives are a plain ordered string list with no stable id
                <li key={i} className="flex items-center gap-1.5">
                  <Input
                    value={o}
                    placeholder={t`Objective ${position}`}
                    onChange={(e) => setObjective(i, e.target.value)}
                    onBlur={persistTyped}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.currentTarget.blur();
                    }}
                  />
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={t`Remove objective ${position}`}
                    onClick={() => removeObjective(i)}
                  >
                    <X className="size-4" />
                  </Button>
                </li>
              );
            })}
          </ul>
          <Button
            size="sm"
            variant="outline"
            className="self-start gap-1.5"
            onClick={addObjective}
          >
            <Plus className="size-4" /> <Trans>Add objective</Trans>
          </Button>
        </div>

        {/* biome-ignore lint/a11y/noLabelWithoutControl: wraps the <Switch> control (implicit label association) */}
        <label className="flex items-center justify-between gap-2 text-sm">
          <span className="flex flex-col">
            <span className="font-medium">
              <Trans>Skippable</Trans>
            </span>
            <span className="text-xs text-muted-foreground">
              <Trans>
                Playable even if the previous mission is incomplete.
              </Trans>
            </span>
          </span>
          <Switch
            checked={mission.skippable}
            onCheckedChange={(v) => patch({ skippable: v })}
          />
        </label>
      </Group>

      {/* The marker reads the mission as it stands rather than as it was handed
          in, so updating the copy in the field below clears the badge above
          it. */}
      <Group
        title={t`Scenario`}
        summary={scenarioSummary(mission)}
        marker={
          scenarioAttachment(mission, scenarios).state === "stale" ? (
            <StaleScenarioBadge />
          ) : undefined
        }
        open={groups.scenario}
        onOpenChange={(o) => setGroup("scenario", o)}
      >
        <MissionScenarioField mission={mission} onChange={replace} />
      </Group>

      <Group
        title={t`Presentation`}
        summary={presentationSummary(mission)}
        marker={
          captionsWillNotShow(mission) || layoutFallsBack(campaign, mission) ? (
            <span className="flex flex-wrap gap-1.5">
              {captionsWillNotShow(mission) && <UntimedScriptBadge />}
              {layoutFallsBack(campaign, mission) && <LayoutFallbackBadge />}
            </span>
          ) : undefined
        }
        open={groups.presentation}
        onOpenChange={(o) => setGroup("presentation", o)}
      >
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">
            <Trans>Panorama</Trans>
          </span>
          <p className="text-xs text-muted-foreground">
            <Trans>
              The briefing backdrop: a horizontally-tiling image, a looping
              muted video, the mission's map as a full-screen spinning 3D
              preview, or one of the game's units turning on the spot.
            </Trans>
          </p>
          <SlotSourceSelect
            value={slotSourceValue(panoramaSlot)}
            onValueChange={(v) => patchSlot("panorama", v, panoramaSlot)}
            emptyLabel={mapBackdrop ? t`Campaign map` : undefined}
          />
          {mission.panoramaMap ? (
            <>
              <MapPreviewTuning
                config={mission.panoramaMap}
                onChange={(panoramaMap) => patch({ panoramaMap })}
              />
              <PreviewBox>
                <MissionMapBackground
                  mapName={mission.snapshot.mapName}
                  gameName={mission.snapshot.gameName}
                  config={mission.panoramaMap}
                />
              </PreviewBox>
            </>
          ) : mission.panoramaUnit ? (
            <UnitSlotEditor
              gameName={mission.snapshot.gameName}
              variant="background"
              config={mission.panoramaUnit}
              onChange={(panoramaUnit) => patch({ panoramaUnit })}
            />
          ) : (
            <>
              {mission.panorama && (
                <PanoramaScroller
                  campaignId={campaignId}
                  panorama={mission.panorama}
                  playback={mission.panoramaPlayback}
                />
              )}
              {mission.panorama &&
                (refIsVideo(mission.panorama) ? (
                  <PlaybackTuning
                    playback={mission.panoramaPlayback}
                    defaults={DECORATIVE_DEFAULTS}
                    decorative
                    showAutoplay
                    showLoop
                    showMuted
                    onChange={(panoramaPlayback) => patch({ panoramaPlayback })}
                  />
                ) : (
                  <PlaybackTuning
                    playback={mission.panoramaPlayback}
                    defaults={DECORATIVE_DEFAULTS}
                    showScroll
                    onChange={(panoramaPlayback) => patch({ panoramaPlayback })}
                  />
                ))}
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5"
                  onClick={pickImage}
                >
                  <Image className="size-4" />{" "}
                  {mission.panorama
                    ? t`Replace media`
                    : t`Choose image or video`}
                </Button>
                <ArchiveMediaImportButton
                  campaignId={campaignId}
                  gameName={mission.snapshot.gameName}
                  mediaType="image"
                  onImported={importPanoramaFromArchive}
                />
                {mission.panorama && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="gap-1.5"
                    onClick={removeImage}
                  >
                    <Trash2 className="size-4" /> <Trans>Remove</Trans>
                  </Button>
                )}
              </div>
            </>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">
            <Trans>Side graphic</Trans>
          </span>
          <p className="text-xs text-muted-foreground">
            <Trans>
              Shown beside the briefing card: a still image, a looping muted
              video, or the mission's map or one of the game's units as a
              drag-to-rotate spinning preview layered over the backdrop.
            </Trans>
          </p>
          <SlotSourceSelect
            value={slotSourceValue(sideGraphicSlot)}
            onValueChange={(v) => patchSlot("sideGraphic", v, sideGraphicSlot)}
          />
          {mission.sideGraphicMap ? (
            <>
              <MapPreviewTuning
                config={mission.sideGraphicMap}
                onChange={(sideGraphicMap) => patch({ sideGraphicMap })}
              />
              <PreviewBox>
                <MissionMapSideGraphic
                  mapName={mission.snapshot.mapName}
                  gameName={mission.snapshot.gameName}
                  config={mission.sideGraphicMap}
                />
              </PreviewBox>
            </>
          ) : mission.sideGraphicUnit ? (
            <UnitSlotEditor
              gameName={mission.snapshot.gameName}
              variant="side"
              config={mission.sideGraphicUnit}
              onChange={(sideGraphicUnit) => patch({ sideGraphicUnit })}
            />
          ) : (
            <>
              <CampaignImageField
                campaignId={campaignId}
                kind="sideGraphic"
                value={mission.sideGraphic}
                onChange={(sideGraphic) => patch({ sideGraphic })}
                label={t`Image or video`}
                help={t`A unit render or emblem, for example. Image transparency is kept; a video loops muted.`}
                gameName={mission.snapshot.gameName}
                allowVideo
                preview={
                  <div className="rounded-md border border-border/50 bg-muted p-2">
                    <CampaignImage
                      campaignId={campaignId}
                      image={mission.sideGraphic}
                      alt=""
                      className="mx-auto max-h-40 object-contain"
                    />
                  </div>
                }
              />
              {refIsVideo(mission.sideGraphic) && (
                <PlaybackTuning
                  playback={mission.sideGraphicPlayback}
                  defaults={DECORATIVE_DEFAULTS}
                  decorative
                  showAutoplay
                  showLoop
                  showMuted
                  onChange={(sideGraphicPlayback) =>
                    patch({ sideGraphicPlayback })
                  }
                />
              )}
            </>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <MissionAvField
            campaignId={campaignId}
            kind="audio"
            value={mission.voiceover}
            onChange={(voiceover) => patch({ voiceover })}
            label={t`Briefing voiceover`}
            help={t`Optional audio played on the briefing screen.`}
            gameName={mission.snapshot.gameName}
            mediaRef={(el) => {
              voiceoverEl.current = el;
            }}
          />
          {mission.voiceover && (
            <PlaybackTuning
              playback={mission.voiceoverPlayback}
              defaults={CUE_DEFAULTS}
              showAutoplay
              showLoop
              showMuted
              onChange={(voiceoverPlayback) => patch({ voiceoverPlayback })}
            />
          )}
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">
            <Trans>Voiceover script</Trans>
          </span>
          <ScriptEditor
            lines={mission.script ?? []}
            cast={cast}
            clock={
              mission.voiceover
                ? () => voiceoverEl.current?.currentTime ?? 0
                : undefined
            }
            onChange={(lines) => patch(scriptChange("script", lines))}
            onEdit={(lines) => edit(scriptChange("script", lines))}
            onCommit={persistTyped}
            onImport={(lines, added) => importScript("script", lines, added)}
          />
        </div>

        <div className="flex flex-col gap-2">
          <MissionAvField
            campaignId={campaignId}
            kind="video"
            value={mission.cutscene}
            onChange={(cutscene) => patch({ cutscene })}
            label={t`Intro cutscene`}
            help={t`Optional video offered on the briefing screen.`}
            gameName={mission.snapshot.gameName}
            mediaRef={(el) => {
              cutsceneEl.current = el;
            }}
          />
          {mission.cutscene && (
            <PlaybackTuning
              playback={mission.cutscenePlayback}
              defaults={CUE_DEFAULTS}
              showAutoplay
              showLoop
              showMuted
              onChange={(cutscenePlayback) => patch({ cutscenePlayback })}
            />
          )}
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">
            <Trans>Cutscene script</Trans>
          </span>
          <ScriptEditor
            lines={mission.cutsceneScript ?? []}
            cast={cast}
            clock={
              mission.cutscene
                ? () => cutsceneEl.current?.currentTime ?? 0
                : undefined
            }
            onChange={(lines) => patch(scriptChange("cutsceneScript", lines))}
            onEdit={(lines) => edit(scriptChange("cutsceneScript", lines))}
            onCommit={persistTyped}
            onImport={(lines, added) =>
              importScript("cutsceneScript", lines, added)
            }
          />
        </div>

        <MissionBriefingSettings
          mission={mission}
          campaign={campaign}
          onPatch={patch}
          onEdit={edit}
          onCommit={persistTyped}
        />
      </Group>

      <Group
        title={t`Rules`}
        summary={rulesSummary(mission)}
        open={groups.rules}
        onOpenChange={(o) => setGroup("rules", o)}
      >
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">
            <Trans>Unit restrictions</Trans>
          </span>
          <UnitRestrictions
            gameName={mission.snapshot.gameName}
            builtUnits={builtUnits}
            disabledUnits={mission.disabledUnits}
            onChange={(disabledUnits) => patch({ disabledUnits })}
          />
        </div>
      </Group>

      {/* The drawer's scrolling box is padded by 4px, so bottom-0 would leave a
          strip under the footer for the fields to show through. */}
      <div className="sticky -bottom-1 flex items-center justify-between gap-2 border-t border-border/50 bg-background py-3">
        <RevertButton disabled={!changed(mission, initial)} onRevert={revert} />
        {/* A real click blurs the box it came from, which writes it. This is
            for the ones that do not: a keyboard activation, or a click a
            handler somewhere swallowed the focus change from. */}
        <Button
          onClick={() => {
            persistTyped();
            drawer.close();
          }}
        >
          <Trans>Close</Trans>
        </Button>
      </div>
    </div>
  );
}
