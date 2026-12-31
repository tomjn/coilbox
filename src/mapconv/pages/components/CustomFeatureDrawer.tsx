import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { AlertCircle, Loader2, X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { type FormEvent, useEffect, useState } from "react";
import { CheckField, Field } from "@/components/Field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { errorText } from "@/lib/helpers";
import {
  type CustomFeature,
  type FeatureModelInfo,
  mcInspectFeatureModel,
  mcSaveCustomFeature,
  mcTextureHasAlpha,
} from "../../bindings";
import { PathField } from "./PathField";

/** The longest name a map file holds (`MAX_NAME_BYTES` in `features.rs`). */
const MAX_NAME = 31;

/** Names some games shade as a wreck. */
const WRECK_MARKS = ["_x", "_dead", "_heap"];

/** The formats games read a normal map from. */
const NORMAL_FORMATS = ["png", "dds", "tga", "jpg", "bmp"];

/** The formats a copy with alpha 0 can be saved in. */
const ALPHA_FORMATS = ["png", "tga", "tif", "tiff"];

const extensionOf = (name: string) =>
  name.slice(name.lastIndexOf(".") + 1).toLowerCase();

/** A feature name made from a model's file name. */
export function nameFromFile(path: string): string {
  const file = path.split(/[\\/]/).pop() ?? "";
  return file
    .replace(/\.[^.]*$/, "")
    .replace(/[^A-Za-z0-9_]+/g, "_")
    .slice(0, MAX_NAME);
}

/** A field's text as a number of 0 or more, or null when it is not one. */
function amount(text: string): number | null {
  const n = Number(text);
  return text.trim() !== "" && Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * The right-hand drawer behind "Add your own" (issue #6088): a feature made
 * from an `.s3o` and written into the map's `objects3d/`, `unittextures/` and
 * `features/`. With `edited` it changes a feature coilbox wrote, keeping the
 * model and textures the map holds unless others are picked.
 */
export function CustomFeatureDrawer({
  folder,
  edited,
  features,
  gameNames,
  onClose,
  onSaved,
}: {
  folder: string;
  edited?: CustomFeature;
  /** Every definition the map already has. */
  features: readonly CustomFeature[];
  /** The names the chosen game defines. */
  gameNames: readonly string[];
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const { t } = useLingui();
  const [model, setModel] = useState("");
  const [name, setName] = useState(edited?.name ?? "");
  const [description, setDescription] = useState(edited?.description ?? "");
  const [footprintX, setFootprintX] = useState(String(edited?.footprintX ?? 2));
  const [footprintZ, setFootprintZ] = useState(String(edited?.footprintZ ?? 2));
  const [height, setHeight] = useState(edited ? String(edited.height) : "");
  const [blocking, setBlocking] = useState(edited?.blocking ?? true);
  const [reclaimable, setReclaimable] = useState(edited?.reclaimable ?? true);
  const [metal, setMetal] = useState(String(edited?.metal ?? 0));
  const [energy, setEnergy] = useState(String(edited?.energy ?? 0));
  const [damage, setDamage] = useState(String(edited?.damage ?? 100));
  const [info, setInfo] = useState<FeatureModelInfo | null>(null);
  const [texture1, setTexture1] = useState("");
  const [texture2, setTexture2] = useState("");
  const [normal, setNormal] = useState("");
  const [pbr, setPbr] = useState(false);
  const [noAlpha, setNoAlpha] = useState(false);
  const [clearAlpha, setClearAlpha] = useState(true);
  const [saving, setSaving] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The picked model, or else the one the edited feature already has.
  const kept = edited?.object ? `${folder}/objects3d/${edited.object}` : "";
  const read = model || kept;
  const isKept = read === kept;
  const light = edited?.light;
  const keptNormal = light?.normal ? `${folder}/${light.normal}` : "";
  const keptPbr = light?.pbr ?? false;
  // A picked model is the same in every game.
  const canLight = !(isKept && light?.byGame);
  useEffect(() => {
    setInfo(null);
    setTexture1("");
    setTexture2("");
    setNormal("");
    setPbr(false);
    setReadError(null);
    if (!read) return;
    let live = true;
    mcInspectFeatureModel({ folder, model: read })
      .then((found) => {
        if (!live) return;
        setInfo(found);
        setTexture1(found.found1 ?? "");
        setTexture2(found.found2 ?? "");
        setNormal(isKept ? keptNormal : (found.normal ?? ""));
        setPbr(isKept ? keptPbr : (found.pbr ?? false));
        // Only a model the author picks fills the fields in.
        if (!isKept) {
          setName((n) => n || nameFromFile(read));
          setHeight(String(Math.round(found.height)));
        }
      })
      .catch((e: unknown) => {
        if (live) setReadError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [folder, read, isKept, keptNormal, keptPbr]);

  useEffect(() => {
    setNoAlpha(false);
    if (!texture1) return;
    let live = true;
    mcTextureHasAlpha({ path: texture1 })
      .then((has) => {
        if (live) setNoAlpha(has === false);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [texture1]);

  const lower = name.toLowerCase();
  const nameError = !name
    ? null
    : !/^[A-Za-z0-9_]+$/.test(name)
      ? t`A name is letters, numbers and underscores.`
      : name.length > MAX_NAME
        ? t`A name is at most 31 characters.`
        : features.some((f) => f.name === lower && f.name !== edited?.name)
          ? t`This map already has a feature of that name.`
          : lower !== edited?.name &&
              gameNames.some((n) => n.toLowerCase() === lower)
            ? t`The game already has a feature of that name.`
            : null;
  const wreck = WRECK_MARKS.find((mark) => lower.includes(mark));
  const footprints = [footprintX, footprintZ].map(Number);
  const numbers = [height, metal, energy, damage].map(amount);
  const numbersOk =
    footprints.every((n) => Number.isInteger(n) && n > 0) &&
    numbers.every((n) => n !== null);
  const texturesOk =
    !!info && (!info.texture1 || !!texture1) && (!info.texture2 || !!texture2);
  const canClear = !!info && ALPHA_FORMATS.includes(extensionOf(info.texture1));
  const canSave =
    !saving && !!name && !nameError && numbersOk && texturesOk && !!read;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!canSave) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await mcSaveCustomFeature({
        folder,
        gameNames: [...gameNames],
        feature: {
          name,
          description,
          footprintX: footprints[0],
          footprintZ: footprints[1],
          height: Number(height),
          blocking,
          reclaimable,
          metal: Number(metal),
          energy: Number(energy),
          damage: Number(damage),
          model,
          texture1,
          texture2,
          clearAlpha: noAlpha && canClear && clearAlpha,
          normal: isKept && normal === keptNormal ? undefined : normal,
          pbr: isKept && pbr === keptPbr ? undefined : pbr,
          replaces: edited?.name,
        },
      });
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  const textureFilters = (wanted: string) => [
    { name: t`Images`, extensions: [extensionOf(wanted)] },
  ];
  const number = (
    label: string,
    value: string,
    set: (text: string) => void,
    hint?: string,
  ) => (
    <Field label={label} hint={hint}>
      <Input
        inputMode="numeric"
        value={value}
        onChange={(e) => set(e.target.value)}
        disabled={saving}
      />
    </Field>
  );

  const toggle = (
    label: string,
    checked: boolean,
    set: (on: boolean) => void,
  ) => (
    <Label className="flex items-center gap-2 text-sm font-medium">
      <Switch checked={checked} onCheckedChange={set} disabled={saving} />
      {label}
    </Label>
  );

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/55 backdrop-blur-[1px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content className="fixed inset-y-0 right-0 z-50 flex w-[560px] max-w-[92vw] flex-col border-l border-border bg-background shadow-xl duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right">
          <div className="flex items-center justify-between border-b border-border/60 px-5 py-4">
            <DialogPrimitive.Title className="text-base font-semibold">
              {edited ? t`Edit ${edited.name}` : t`Add your own feature`}
            </DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon" aria-label={t`Close`}>
                <X className="size-4" />
              </Button>
            </DialogPrimitive.Close>
          </div>
          <DialogPrimitive.Description className="sr-only">
            <Trans>Make a map feature from a model file.</Trans>
          </DialogPrimitive.Description>

          <form
            onSubmit={save}
            className="flex min-h-0 flex-1 flex-col gap-5 overflow-auto px-5 py-5"
          >
            <PathField
              label={t`Model`}
              value={model}
              onChange={setModel}
              disabled={saving}
              filters={[{ name: t`Models`, extensions: ["s3o"] }]}
              placeholder={
                edited?.object ? `objects3d/${edited.object}` : undefined
              }
            />
            {readError && (
              <p role="alert" className="break-words text-sm text-destructive">
                {readError}
              </p>
            )}
            {info?.texture1 && (
              <PathField
                label={t`Texture ${info.texture1}`}
                value={texture1}
                onChange={setTexture1}
                disabled={saving}
                filters={textureFilters(info.texture1)}
                preview
              />
            )}
            {noAlpha && info?.texture1 && (
              <div className="space-y-2">
                <p
                  role="status"
                  className="text-sm text-amber-600 dark:text-amber-400"
                >
                  <Trans>
                    This texture has no alpha channel, so the game paints all of
                    it in the team colour and the feature looks near black.
                  </Trans>
                </p>
                {canClear ? (
                  <CheckField
                    label={t`Save a copy with alpha 0`}
                    checked={clearAlpha}
                    onChange={setClearAlpha}
                    disabled={saving}
                  />
                ) : (
                  <p className="text-sm">
                    <Trans>
                      Add an alpha channel of 0 to it in an image editor.
                    </Trans>
                  </p>
                )}
              </div>
            )}
            {info?.texture2 && (
              <PathField
                label={t`Texture ${info.texture2}`}
                value={texture2}
                onChange={setTexture2}
                disabled={saving}
                filters={textureFilters(info.texture2)}
                preview
              />
            )}
            {info?.texture2 &&
              canLight &&
              toggle(t`Glow and metal from the second texture`, pbr, setPbr)}
            {info && canLight && (
              <PathField
                label={t`Normal map`}
                value={normal}
                onChange={setNormal}
                disabled={saving}
                filters={[{ name: t`Images`, extensions: NORMAL_FORMATS }]}
                preview
              />
            )}
            <Field label={t`Name`} hint={t`letters, numbers and underscores`}>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={saving}
                aria-invalid={!!nameError}
              />
            </Field>
            {nameError && (
              <p role="alert" className="text-sm text-destructive">
                {nameError}
              </p>
            )}
            {wreck && (
              <p
                role="status"
                className="text-sm text-amber-600 dark:text-amber-400"
              >
                <Trans>
                  Some games shade a feature whose name contains {wreck} as a
                  wreck.
                </Trans>
              </p>
            )}
            <Field label={t`Description`}>
              <Input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                disabled={saving}
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              {number(t`Footprint X`, footprintX, setFootprintX)}
              {number(t`Footprint Z`, footprintZ, setFootprintZ)}
              {number(t`Height`, height, setHeight, t`in elmos`)}
              {number(t`Health`, damage, setDamage)}
            </div>
            {toggle(t`Blocks units`, blocking, setBlocking)}
            {toggle(t`Reclaimable`, reclaimable, setReclaimable)}
            {reclaimable && (
              <div className="grid grid-cols-2 gap-3">
                {number(t`Metal`, metal, setMetal)}
                {number(t`Energy`, energy, setEnergy)}
              </div>
            )}
            {error && (
              <Alert variant="destructive" className="p-2.5">
                <AlertCircle size={14} />
                <AlertDescription className="text-xs">
                  <p>{error}</p>
                </AlertDescription>
              </Alert>
            )}
            <div className="flex justify-end">
              <Button type="submit" disabled={!canSave}>
                {saving && <Loader2 className="animate-spin" />}
                {edited ? t`Save feature` : t`Add feature`}
              </Button>
            </div>
          </form>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
