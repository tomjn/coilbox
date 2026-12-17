/** What New project asks for and shows for generated land (#6102). */
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { Dices, Loader2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import { layoutOptionsFor } from "@/conquest/pages/components/mapShapeOptions";
import { PlanetSwatch } from "@/conquest/pages/components/PlanetSwatch";
import { PLANETS, type PlanetId, planetOf } from "@/conquest/planets";
import { type LandLayout, landLayoutsFor } from "@/conquest/terrainGen";
import { errorText } from "@/lib/helpers";
import {
  type BuiltLand,
  type LandChoices,
  type LandScale,
  mapSamples,
  middleStrip,
} from "../../generatedLand";
import { buildLandOffThread } from "../../generatedLandJobs";
import { MapPreview3D } from "./MapPreview3D";

export interface LandFields {
  planet: PlanetId;
  shape: LandLayout;
  seed: string;
  highest: string;
  deepest: string;
}

interface Units {
  width: number;
  height: number;
}

const randomSeed = () => String(Math.floor(Math.random() * 1_000_000));

export const landFieldDefaults = (): LandFields => ({
  planet: "temperate",
  shape: "continent",
  seed: randomSeed(),
  highest: "400",
  deepest: "100",
});

/** The fields as the generator takes them, or null while one does not read. */
export function landScale(
  fields: LandFields,
  units: Units,
): { choices: LandChoices; scale: LandScale } | null {
  const seed = Number(fields.seed);
  const highest = Number(fields.highest);
  const deepest = Number(fields.deepest);
  if (fields.seed.trim() === "" || !Number.isInteger(seed) || seed < 0) {
    return null;
  }
  if (![highest, deepest].every((v) => Number.isFinite(v) && v > 0)) {
    return null;
  }
  return {
    choices: { seed, planet: fields.planet, shape: fields.shape },
    scale: { ...units, highest, deepest },
  };
}

/** A buffer's bytes as base64, for a command's argument. */
export function base64(data: Uint16Array | Uint8ClampedArray): string {
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(text);
}

export function GeneratedLandFields({
  value,
  onChange,
  disabled,
}: {
  value: LandFields;
  onChange: (value: LandFields) => void;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  const planets = PLANETS.map((id) => ({
    value: id,
    label: planetOf(id).label,
    icon: <PlanetSwatch planet={id} />,
  }));
  const layouts = layoutOptionsFor("territories", value.planet).filter(
    (o) => o.value !== "random",
  );
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t`Planet`}>
          <OptionSelect
            value={value.planet}
            onValueChange={(v) => {
              const planet = v as PlanetId;
              const shape = landLayoutsFor(planet).includes(value.shape)
                ? value.shape
                : "continent";
              onChange({ ...value, planet, shape });
            }}
            options={planets}
            disabled={disabled}
          />
        </Field>
        <Field label={t`Land layout`}>
          <OptionSelect
            value={value.shape}
            onValueChange={(v) =>
              onChange({ ...value, shape: v as LandLayout })
            }
            options={layouts}
            disabled={disabled}
          />
        </Field>
      </div>
      <div className="flex items-end gap-2">
        <Field label={t`Seed`} className="flex-1">
          <Input
            type="number"
            min={0}
            step={1}
            value={value.seed}
            onChange={(e) => onChange({ ...value, seed: e.target.value })}
            disabled={disabled}
          />
        </Field>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={t`New random seed`}
          title={t`New random seed`}
          onClick={() => onChange({ ...value, seed: randomSeed() })}
          disabled={disabled}
        >
          <Dices />
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t`Highest ground`} hint={t`elmos above the sea`}>
          <Input
            type="number"
            min={1}
            step="any"
            value={value.highest}
            onChange={(e) => onChange({ ...value, highest: e.target.value })}
            disabled={disabled}
          />
        </Field>
        <Field label={t`Deepest sea`} hint={t`elmos below the sea`}>
          <Input
            type="number"
            min={1}
            step="any"
            value={value.deepest}
            onChange={(e) => onChange({ ...value, deepest: e.target.value })}
            disabled={disabled}
          />
        </Field>
      </div>
    </>
  );
}

/** The strip of the generator's picture a map takes, as a `data:` URL. */
function stripPicture(built: BuiltLand, units: Units): string | undefined {
  const full = document.createElement("canvas");
  full.width = full.height = built.side;
  const strip = middleStrip(units.width, units.height);
  const out = document.createElement("canvas");
  out.width = Math.round(built.side * strip.w);
  out.height = Math.round(built.side * strip.h);
  const from = full.getContext("2d");
  const to = out.getContext("2d");
  if (!from || !to) return undefined;
  const pixels = from.createImageData(built.side, built.side);
  pixels.data.set(built.picture);
  from.putImageData(pixels, 0, 0);
  to.drawImage(full, -built.side * strip.x, -built.side * strip.y);
  return out.toDataURL();
}

/** Samples along the longer side of the preview's heightmap. */
const PREVIEW_UNITS = 8;

interface Shown {
  words: { words: Uint16Array; width: number; height: number };
  texture: string | undefined;
  units: Units;
  scale: LandScale;
}

/** The land for the current choices in 3D. */
export function GeneratedLandPreview({
  land,
  units,
}: {
  land: LandFields;
  units: Units;
}) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { width, height } = units;
  const wanted = useMemo(
    () => landScale(land, { width, height }),
    [land, width, height],
  );
  // One build at a time: what is asked for while it runs replaces the last ask.
  const next = useRef<typeof wanted>(null);
  const running = useRef(false);

  useEffect(() => {
    if (!wanted) return;
    next.current = wanted;
    if (running.current) return;
    running.current = true;
    setBusy(true);
    void (async () => {
      for (let ask = next.current; ask; ask = next.current) {
        next.current = null;
        const { choices, scale } = ask;
        const size = { width: scale.width, height: scale.height };
        const shrink = PREVIEW_UNITS / Math.max(size.width, size.height);
        const columns = mapSamples(size.width * shrink);
        const rows = Math.round(mapSamples(size.height * shrink));
        try {
          const built = await buildLandOffThread({
            choices,
            scale,
            columns: Math.round(columns),
            rows,
          });
          const words = {
            words: built.heights,
            width: Math.round(columns),
            height: rows,
          };
          // React's development build walks a changed prop's arrays element by
          // element, which for these takes seconds.
          Object.defineProperty(words, "words", { enumerable: false });
          setShown({
            words,
            texture: stripPicture(built, size),
            units: size,
            scale,
          });
          setError(null);
        } catch (e) {
          setError(errorText(e));
        }
      }
      running.current = false;
      setBusy(false);
    })();
  }, [wanted]);

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 items-center border-l border-border/60">
      {shown && (
        <MapPreview3D
          heightWords={shown.words}
          textureSrc={shown.texture}
          minHeight={-shown.scale.deepest}
          maxHeight={shown.scale.highest}
          worldWidth={shown.units.width * 512}
          worldHeight={shown.units.height * 512}
          // Wider than it is tall, or the view cuts off the map's sides.
          className="aspect-[16/10] h-auto max-h-full w-full"
          framed={false}
        />
      )}
      {busy && (
        <p
          role="status"
          className="absolute top-3 left-3 flex items-center gap-2 text-xs text-muted-foreground"
        >
          <Loader2 className="size-4 animate-spin" />
          <Trans>Generating the land</Trans>
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="absolute top-3 left-3 text-xs text-destructive"
        >
          {error}
        </p>
      )}
    </div>
  );
}
