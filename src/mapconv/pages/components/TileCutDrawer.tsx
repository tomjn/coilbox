import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn, Input } from "@picoframe/frame";
import { AlertCircle, Loader2, X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { errorText } from "@/lib/helpers";
import {
  type CutSeen,
  mcCutTile,
  mcForgetCut,
  mcSaveCutTile,
  type TileCut,
} from "../../bindings";
import {
  canCutInto,
  NO_SEA,
  SEA_KINDS,
  type SeaKind,
  seaKind,
} from "../../tileCut";
import { cutPicture, stepFor } from "../../tilePictures";
import { CommitField, parseNumber } from "./CommitField";
import { type CutPiece, useTileTool } from "./tileToolContext";

/** The choice that stands for a set still to be made. No set can have this id. */
const NEW_SET = ".new";

/** The widths of Level the edges in elmos: its steps, and what it starts at. */
const LEVEL_STEP = 16;
const LEVEL_START = 32;

/** The width of the picture of the piece in pixels, for a screen with two to a CSS pixel. */
const PICTURE_WIDTH = 1040;

/** The right hand drawer that makes a tile of a piece of the map (issue #6447). */
export function TileCutDrawer({ piece }: { piece: CutPiece }) {
  const { t } = useLingui();
  const { cut, installed } = useTileTool();
  const { area, map } = piece;
  const { sizeX, sizeZ } = area;
  // This follows the piece until the author changes it.
  const [ownSea, setSea] = useState<SeaKind | typeof NO_SEA | null>(null);
  const noSea = ownSea === NO_SEA;
  const source = useMemo<TileCut>(
    () => ({ ...map.source, area, noSea }),
    [map, area, noSea],
  );

  const [base, setBase] = useState<number | null>(null);
  const [levels, setLevels] = useState(false);
  const widest = Math.min(sizeX, sizeZ) / 2;
  const [width, setWidth] = useState(Math.min(LEVEL_START, widest));
  // What the thumb is at, while it is held.
  const [held, setHeld] = useState(width);
  const level = levels ? width : 0;

  const [seen, setSeen] = useState<CutSeen | null>(null);
  const [picture, setPicture] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const reading = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    const step = stepFor(Math.max(sizeX, sizeZ), PICTURE_WIDTH);
    const read = async () => {
      try {
        const found = await mcCutTile({
          cut: source,
          shape: { base, level },
          step,
        });
        if (!live) return;
        setSeen(found);
        const drawn = await cutPicture(found, { sizeX, sizeZ }, PICTURE_WIDTH);
        if (live) setPicture(drawn);
      } catch (e) {
        if (live) setError(errorText(e));
      } finally {
        if (live) setLoading(false);
      }
    };
    reading.current = read();
    return () => {
      live = false;
    };
  }, [source, sizeX, sizeZ, base, level]);
  // One that is still being read would be kept after this.
  useEffect(
    () => () => {
      void reading.current.then(() => mcForgetCut(undefined)).catch(() => {});
    },
    [],
  );

  const sets = (installed.sets ?? []).flatMap(({ id, set }) =>
    set && canCutInto(id) ? [set] : [],
  );
  const [picked, setPicked] = useState(cut.last?.set ?? NEW_SET);
  const set = sets.find(({ id }) => id === picked);
  const [newSet, setNewSet] = useState("");
  const [name, setName] = useState("");
  // These follow the set and the piece until the author changes them.
  const [ownWorld, setWorld] = useState<string | null>(null);
  const [ownLight, setLight] = useState<boolean | null>(null);
  const [features, setFeatures] = useState(true);
  const world = ownWorld ?? set?.tiles[0]?.world ?? seen?.world ?? "";
  const sea = ownSea ?? seaKind(seen?.tileSea ?? null, map);
  const paintedLight = ownLight ?? seen?.paintedLight ?? false;

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const ready =
    !!seen &&
    !loading &&
    !error &&
    !!name.trim() &&
    !!world.trim() &&
    (!!set || !!newSet.trim());
  async function save() {
    if (!ready || saving) return;
    setSaving(true);
    setSaveError(null);
    const { name: mapName, author, damage } = map;
    try {
      const saved = await mcSaveCutTile({
        cut: source,
        shape: { base, level },
        wanted: {
          ...(set ? { set: set.id } : { newSet }),
          name,
          world,
          ...(seen?.sea && sea !== NO_SEA && { sea }),
          paintedLight,
          features,
          source: author
            ? t`Cut from ${mapName} by ${author}`
            : t`Cut from ${mapName}`,
          ...(damage > 0 && { damage }),
        },
      });
      await cut.saved(saved.set);
    } catch (e) {
      setSaveError(errorText(e));
      setSaving(false);
    }
  }

  const seas = [...SEA_KINDS, NO_SEA] as const;
  const seaNames: Record<(typeof seas)[number], string> = {
    water: t`Water`,
    acid: t`Acid`,
    lava: t`Lava`,
    cloud: t`Cloud`,
    none: t`None`,
  };
  const uneven = seen ? Math.max(0.1, Math.round(seen.edges * 10) / 10) : 0;
  const apart = uneven < 1 ? uneven : Math.round(uneven);

  return (
    <DialogPrimitive.Root
      open
      onOpenChange={(open) => !open && !saving && cut.close()}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/55 backdrop-blur-[1px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          // The page would put the Tiles tool down on the same press.
          onEscapeKeyDown={(event) => event.stopPropagation()}
          className="fixed inset-y-0 right-0 z-50 flex w-[560px] max-w-[92vw] flex-col border-l border-border bg-background shadow-xl duration-200 data-[state=open]:animate-in data-[state=open]:slide-in-from-right"
        >
          <div className="flex items-center justify-between border-b border-border/60 px-5 py-4">
            <DialogPrimitive.Title className="text-base font-semibold">
              <Trans>Cut a tile</Trans>
            </DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon" aria-label={t`Close`}>
                <X className="size-4" />
              </Button>
            </DialogPrimitive.Close>
          </div>
          <form
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-auto px-5 py-5">
              <div className="space-y-2">
                <div className="relative aspect-[25/18] w-full shrink-0 rounded-md border border-border bg-muted/30">
                  {picture && (
                    <img
                      src={picture}
                      alt={t`The piece in 3D`}
                      className={cn(
                        "size-full object-contain",
                        loading && "opacity-60",
                      )}
                    />
                  )}
                  {loading && (
                    <span
                      role="status"
                      aria-label={t`Reading the map`}
                      className="absolute inset-0 flex items-center justify-center"
                    >
                      <Loader2 className="size-6 motion-safe:animate-spin" />
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap justify-between gap-x-4 text-xs text-muted-foreground">
                  <span className="whitespace-nowrap">
                    {`${sizeX} × ${sizeZ}`}
                  </span>
                  {seen && (
                    <span className="whitespace-nowrap">
                      {seen.edges === 0
                        ? t`Edges level`
                        : t`Edges differ by up to ${apart} elmos`}
                    </span>
                  )}
                </div>
              </div>
              {error && <Fault text={error} />}
              {seen?.holes && (
                <Alert variant="warning" className="p-2.5">
                  <AlertCircle size={14} />
                  <AlertDescription className="text-xs">
                    <p>
                      <Trans>
                        This piece has holes in its ground. The tile will be
                        solid there.
                      </Trans>
                    </p>
                  </AlertDescription>
                </Alert>
              )}

              <Field label={t`Name`}>
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={saving}
                />
              </Field>
              <Field label={t`Tile set`}>
                <OptionSelect
                  ariaLabel={t`Tile set`}
                  value={set?.id ?? NEW_SET}
                  onValueChange={setPicked}
                  disabled={saving}
                  options={[
                    ...sets.map(({ id, name }) => ({ value: id, label: name })),
                    { value: NEW_SET, label: t`New set` },
                  ]}
                />
              </Field>
              {!set && (
                <Field label={t`Name of the new set`}>
                  <Input
                    value={newSet}
                    onChange={(e) => setNewSet(e.target.value)}
                    disabled={saving}
                  />
                </Field>
              )}
              <Field label={t`World`}>
                <Input
                  value={world}
                  onChange={(e) => setWorld(e.target.value)}
                  disabled={saving}
                />
              </Field>
              {seen?.sea && (
                <Field label={t`Sea`}>
                  <OptionSelect
                    ariaLabel={t`Sea`}
                    value={sea}
                    onValueChange={(value) =>
                      setSea(seas.find((one) => one === value) ?? null)
                    }
                    disabled={saving}
                    options={seas.map((value) => ({
                      value,
                      label: seaNames[value],
                    }))}
                  />
                </Field>
              )}
              <CommitField
                label={t`Base height`}
                value={
                  seen ? String(Math.round(seen.baseHeight * 100) / 100) : ""
                }
                disabled={saving || !seen}
                onCommit={(text) => setBase(parseNumber(text))}
              />
              <div className="space-y-3">
                <Choice
                  label={t`Level the edges`}
                  checked={levels}
                  disabled={saving}
                  onChange={setLevels}
                />
                {levels && (
                  <div className="flex items-center gap-4">
                    <Slider
                      thumbLabel={t`Width to level`}
                      thumbValueText={t`${held} elmos`}
                      min={LEVEL_STEP}
                      max={widest}
                      step={LEVEL_STEP}
                      value={[held]}
                      disabled={saving}
                      onValueChange={([next]) => setHeld(next)}
                      onValueCommit={([next]) => setWidth(next)}
                    />
                    <span className="w-24 shrink-0 whitespace-nowrap text-right text-sm tabular-nums">
                      <Trans>{held} elmos</Trans>
                    </span>
                  </div>
                )}
              </div>
              {!!seen?.features && (
                <Choice
                  label={t`Include features`}
                  checked={features}
                  disabled={saving}
                  onChange={setFeatures}
                />
              )}
              {!!seen?.leftOut && (
                <p className="text-sm text-muted-foreground">
                  {plural(seen.leftOut, {
                    one: "# feature cannot be copied, and is left out",
                    other: "# features cannot be copied, and are left out",
                  })}
                </p>
              )}
              <Choice
                label={t`Light painted into the picture`}
                checked={paintedLight}
                disabled={saving}
                onChange={setLight}
              />
            </div>
            <div className="flex flex-col items-end gap-3 border-t border-border/60 px-5 py-4">
              {saveError && <Fault text={saveError} />}
              <Button type="submit" disabled={!ready || saving}>
                {saving && <Loader2 className="motion-safe:animate-spin" />}
                <Trans>Save tile</Trans>
              </Button>
            </div>
          </form>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function Fault({ text }: { text: string }) {
  return (
    <Alert variant="destructive" className="p-2.5">
      <AlertCircle size={14} />
      <AlertDescription className="text-xs">
        <p className="break-words">{text}</p>
      </AlertDescription>
    </Alert>
  );
}

function Choice({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-3">
      <Label htmlFor={id} className="whitespace-nowrap font-medium">
        {label}
      </Label>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </div>
  );
}
