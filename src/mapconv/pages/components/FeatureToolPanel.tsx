import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Button, cn } from "@picoframe/frame";
import { useId, useMemo, useState } from "react";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useGameUnits } from "@/content/useGameUnits";
import { FeaturePickerButton } from "@/scenario/pages/components/FeaturePicker";
import {
  deleteFeatures,
  deleteType,
  featuresOfType,
  isVent,
  moveFeatures,
  setAngle,
  typeCounts,
} from "../../featureEdits";
import { renameInRules } from "../../featureRuleEdits";
import { featureLabel } from "../../indoorFeatures";
import { indoorSpots } from "../../indoorSpots";
import {
  type FeaturesOutput,
  featuresOutput,
  type MapDoc,
  type MapFeature,
  marksOf,
} from "../../mapDoc";
import { type MirrorRule, withIndoor, withMarks } from "../../metalEdits";
import { renameKindFeature } from "../../overlayEdits";
import { hasLaidRooms } from "../../roomGround";
import { normalRot } from "../../symmetry";
import { useMirror } from "../../useMirror";
import { useImageFilters } from "./AdvancedOptions";
import { CustomFeatureDrawer } from "./CustomFeatureDrawer";
import { useFeatureTool } from "./featureToolContext";
import { ImageScatterFields } from "./ImageScatterFields";
import { ImportFeaturesFields } from "./ImportFeaturesFields";
import { IndoorSpotFields } from "./IndoorSpotFields";
import { MarkField } from "./MarkField";
import type { MapToolPanelProps } from "./mapTools";
import { PathField } from "./PathField";
import { ScatterFields } from "./ScatterFields";
import { DeleteButton, ListRow, PutDownButton } from "./ToolButtons";
import { ToolField } from "./ToolField";
import { ToolPart } from "./ToolPart";

/** One of the ways to add features. The chosen one looks like that of a list. */
const WAY = cn(
  "h-7 flex-1 text-xs data-[state=on]:border-primary",
  "data-[state=on]:bg-accent data-[state=on]:text-foreground",
);

/** A number as the fields show it: at most two places. */
const round = (n: number) => String(Math.round(n * 100) / 100);

/**
 * The Features tool's panel: the offer to take what the project's files place,
 * the Place, Scatter and From image switch, the picker or the scatter settings,
 * every type placed with its count, and the angle of the feature in hand or the
 * position and angle of the selected one. Every change goes through `change`,
 * so the rail's undo takes it back.
 */
export function FeatureToolPanel({ doc, change }: MapToolPanelProps) {
  const { t } = useLingui();
  const tool = useFeatureTool();
  const { symmetry, worldWidth, worldHeight, mirror } = useMirror();
  const rule: MirrorRule = { symmetry, worldWidth, worldHeight, on: mirror };
  const features = doc.features;
  const selected = tool.selected.filter((i) => !!features[i]);
  const one = selected.length === 1 ? features[selected[0]] : undefined;

  const { units } = useGameUnits(tool.gameName);
  const unitNames = useMemo(
    () => new Set(units.map((u) => u.name.toLowerCase())),
    [units],
  );

  const setFeatures = (next: MapFeature[]) =>
    change({ ...doc, features: next });

  const commitAxis = (axis: "x" | "z") => (n: number) => {
    if (!one) return;
    const edit = moveFeatures(
      features,
      selected,
      { x: 0, z: 0, [axis]: n - one[axis] },
      rule,
    );
    setFeatures(edit.features);
    tool.select(edit.selected);
  };

  const commitAngle = (n: number) => {
    if (!one) {
      tool.setAngle(normalRot(n));
      return;
    }
    const edit = setAngle(features, selected[0], n, rule);
    setFeatures(edit.features);
    tool.select(edit.selected);
  };

  const counts = typeCounts(features);
  const selectedTypes = new Set(
    selected.map((i) => features[i].name.toLowerCase()),
  );
  const onlyName =
    selectedTypes.size === 1 ? features[selected[0]].name : undefined;
  const onlyType = onlyName && featureLabel(onlyName);
  const ofOnlyType = onlyName ? featuresOfType(features, onlyName).length : 0;

  const ventMarks = one ? one.marks : marksOf(doc, tool.newMark);
  const chooseMark = (name: string | null, from: MapDoc) => {
    tool.setNewMark(name);
    if (!one) {
      // A picture that was added is listed with no vent to hold it.
      if (from !== doc) change(from);
      return;
    }
    const marked = withMarks(features, selected[0], marksOf(from, name));
    change({ ...from, features: marked });
    tool.select(selected);
  };

  const inHand = tool.mode === "place" && tool.chosen !== "";
  const angleField = (
    <ToolField
      label={t`Angle`}
      unit="°"
      value={round(one ? one.rot : tool.angle)}
      disabled={!one && tool.randomAngle}
      onCommit={commitAngle}
    />
  );
  const size = { width: rule.worldWidth, height: rule.worldHeight };
  const inside =
    one &&
    isVent(one.name) &&
    indoorSpots(doc, size).find((spot) => spot.of === one);
  const markField = isVent(one ? one.name : tool.chosen) && (
    <MarkField
      doc={doc}
      folder={tool.custom.folder}
      marks={ventMarks ?? []}
      none={doc.ventMark ? t`Vent mark` : undefined}
      change={change}
      onChoose={chooseMark}
    />
  );

  return (
    <div className="space-y-2">
      {features.length === 0 && tool.offer.length > 0 && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setFeatures(tool.offer);
            tool.select([]);
          }}
        >
          {t`Use the ${tool.offer.length} features this folder places`}
        </Button>
      )}
      {features.length === 0 && tool.authorsOwn > 0 && (
        <p className="text-xs text-muted-foreground">
          <Plural
            value={tool.authorsOwn}
            one="The map has Lua of its own that places # feature. That stays as it is, and once you place one here the 3D view does not show it."
            other="The map has Lua of its own that places # features. Those stay as they are, and once you place one here the 3D view does not show them."
          />
        </p>
      )}
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        spacing={1}
        className="w-full"
        aria-label={t`How to add features`}
        value={tool.mode}
        onValueChange={(mode) => {
          if (mode === "place" || mode === "scatter" || mode === "image")
            tool.setMode(mode);
        }}
      >
        <ToggleGroupItem value="place" className={WAY}>
          <Trans context="put in place">Place</Trans>
        </ToggleGroupItem>
        <ToggleGroupItem
          value="scatter"
          className={WAY}
          title={t`Drag to add features. Shift drag removes them.`}
        >
          <Trans>Scatter</Trans>
        </ToggleGroupItem>
        <ToggleGroupItem
          value="image"
          className={WAY}
          title={t`Scatter from an image`}
        >
          <Trans>From image</Trans>
        </ToggleGroupItem>
      </ToggleGroup>
      {tool.mode === "scatter" ? (
        <ScatterFields units={unitNames} />
      ) : tool.mode === "image" ? (
        <ImageScatterFields units={unitNames} />
      ) : (
        <FeaturePickerButton
          features={tool.types}
          units={unitNames}
          // What is in hand is named below, with the button that puts it down.
          value=""
          onValueChange={tool.choose}
          onClear={() => {}}
          loading={tool.typesLoading}
          source={tool.source}
          className="w-full"
        />
      )}
      {counts.length > 0 && (
        <ul aria-label={t`Types placed`} className="max-h-48 overflow-auto">
          {counts.map(({ name, count }) => {
            const all = featuresOfType(features, name);
            const on = all.length > 0 && all.every((i) => selected.includes(i));
            return (
              <li key={name.toLowerCase()}>
                <ListRow
                  on={on}
                  className="justify-between"
                  onClick={() => tool.select(all)}
                >
                  <span className="truncate">{featureLabel(name)}</span>
                  <span>{count}</span>
                </ListRow>
              </li>
            );
          })}
        </ul>
      )}
      {inHand && (
        <ToolPart
          name={featureLabel(tool.chosen)}
          end={
            <PutDownButton
              label={t`Put down`}
              keyName="Esc"
              onClick={() => tool.choose("")}
            />
          }
        >
          <div className="flex items-center gap-3">
            <div className="flex w-28">{angleField}</div>
            <div className="flex items-center gap-2">
              <Switch
                id="mapconv-random-angle"
                checked={tool.randomAngle}
                onCheckedChange={tool.setRandomAngle}
              />
              <Label
                htmlFor="mapconv-random-angle"
                className="text-xs font-normal"
              >
                <Trans>Random angle</Trans>
              </Label>
            </div>
          </div>
          {markField}
        </ToolPart>
      )}
      {selected.length > 0 && (
        <ToolPart
          name={
            one
              ? featureLabel(one.name)
              : t`${selected.length} features selected`
          }
          end={
            <PutDownButton
              label={t`Clear selection`}
              onClick={() => tool.select([])}
            />
          }
        >
          {one && (
            <>
              <div className="flex flex-wrap gap-1">
                <ToolField
                  label={t`X`}
                  value={round(one.x)}
                  onCommit={commitAxis("x")}
                />
                <ToolField
                  label={t`Z`}
                  value={round(one.z)}
                  onCommit={commitAxis("z")}
                />
                {angleField}
              </div>
              {inside ? (
                <IndoorSpotFields
                  spot={inside}
                  onChange={(indoor) => {
                    setFeatures(
                      withIndoor(features, selected[0], indoor, rule, (f) =>
                        isVent(f.name),
                      ),
                    );
                    tool.select(selected);
                  }}
                />
              ) : (
                markField
              )}
            </>
          )}
          {tool.protectError && (
            <p role="alert" className="break-words text-xs text-destructive">
              {tool.protectError}
            </p>
          )}
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2"
              disabled={tool.protectBusy || tool.whyNotProtect !== null}
              title={tool.whyNotProtect ?? undefined}
              onClick={tool.protect}
            >
              <Trans>Protect the ground</Trans>
            </Button>
            {onlyName && ofOnlyType > selected.length && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2"
                onClick={() => {
                  const edit = deleteType(features, onlyName);
                  setFeatures(edit.features);
                  tool.select(edit.selected);
                }}
              >
                {t`Delete all ${ofOnlyType} of ${onlyType}`}
              </Button>
            )}
            <span className="ml-auto">
              <DeleteButton
                onClick={() => {
                  const edit = deleteFeatures(features, selected, rule);
                  setFeatures(edit.features);
                  tool.select(edit.selected);
                }}
              />
            </span>
          </div>
        </ToolPart>
      )}
      <OwnFeatures doc={doc} change={change} />
      <ImportFeaturesFields />
      <VentMarkField doc={doc} change={change} />
      <WriteFeatures doc={doc} change={change} />
    </div>
  );
}

/** "Add your own", and Edit for the picked type when coilbox wrote it. */
function OwnFeatures({ doc, change }: MapToolPanelProps) {
  const tool = useFeatureTool();
  const { folder, features, errors, gameNames, filesChanged } = tool.custom;
  // Null is closed, and "" is a new feature.
  const [editing, setEditing] = useState<string | null>(null);
  const picked = features.find((f) => f.name === tool.chosen && f.owned);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={!folder}
          onClick={() => setEditing("")}
        >
          <Trans>Add your own</Trans>
        </Button>
        {picked && tool.mode === "place" && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setEditing(picked.name)}
          >
            <Trans>Edit {picked.name}</Trans>
          </Button>
        )}
      </div>
      {errors.map((error) => (
        <p
          key={error}
          role="alert"
          className="break-words text-sm text-destructive"
        >
          {error}
        </p>
      ))}
      {editing !== null && (
        <CustomFeatureDrawer
          folder={folder}
          edited={features.find((f) => f.name === editing)}
          features={features}
          gameNames={gameNames}
          onClose={() => setEditing(null)}
          onSaved={(name) => {
            // Placed features follow a rename.
            if (editing && name !== editing) {
              const features = doc.features.map((f) =>
                f.name.toLowerCase() === editing ? { ...f, name } : f,
              );
              // The kinds of the overlays and the rules follow it too.
              const renamed = renameInRules(
                { ...doc, features },
                editing,
                name,
              );
              change(renameKindFeature(renamed, editing, name));
            }
            tool.choose(name);
            filesChanged();
          }}
        />
      )}
    </div>
  );
}

/**
 * The picture stamped on the texture at each geothermal vent (issue #6087).
 * PyMapConv warns about one whose sides add to more than 1000 pixels, as that
 * is probably the wrong file, and so does this.
 */
function VentMarkField({ doc, change }: MapToolPanelProps) {
  const { t } = useLingui();
  const imageFilters = useImageFilters();
  const { picture, error } = useFeatureTool().ventMark;
  const large = picture && picture.width + picture.height > 1000;
  return (
    <div className="space-y-2">
      <PathField
        label={t`Vent mark`}
        value={doc.ventMark ?? ""}
        onChange={(path) => change({ ...doc, ventMark: path || undefined })}
        preview
        filters={imageFilters}
      />
      {error && (
        <p role="alert" className="break-words text-sm text-destructive">
          {error}
        </p>
      )}
      {large && (
        <p role="status" className="text-sm text-amber-600 dark:text-amber-400">
          <Trans>
            This picture is {picture.width} by {picture.height} pixels. Check it
            is the vent mark you meant to pick.
          </Trans>
        </p>
      )}
    </div>
  );
}

/**
 * How the placed features reach the map. One way only: the map file and a Lua
 * placer together would stand every feature twice.
 */
function WriteFeatures({ doc, change }: MapToolPanelProps) {
  const { t } = useLingui();
  const id = useId();
  const ways: { value: FeaturesOutput; label: string }[] = [
    { value: "smf", label: t`In the map file` },
    { value: "lua", label: t`With Lua, when the match starts` },
    { value: "none", label: t`Do not write them` },
  ];
  const value = featuresOutput(doc, hasLaidRooms(doc.rooms));
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-medium">
        <Trans>Write the features</Trans>
      </legend>
      <RadioGroup
        aria-label={t`Write the features`}
        value={value}
        onValueChange={(picked) => {
          const way = ways.find((w) => w.value === picked);
          if (way && way.value !== value)
            change({
              ...doc,
              outputs: { ...doc.outputs, features: way.value },
            });
        }}
        className="gap-2"
      >
        {ways.map((way) => (
          <div key={way.value} className="flex items-center gap-2">
            <RadioGroupItem id={`${id}-${way.value}`} value={way.value} />
            <Label
              htmlFor={`${id}-${way.value}`}
              className="text-sm font-normal"
            >
              {way.label}
            </Label>
          </div>
        ))}
      </RadioGroup>
    </fieldset>
  );
}
