import { Trans, useLingui } from "@lingui/react/macro";
import { Input } from "@picoframe/frame";
import type { ReactNode } from "react";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import {
  DEFAULT_STRENGTH,
  DEFAULT_TILE_SIZE,
  type GroundDetail,
  type GroundLayer,
  type GroundPicture,
  type LayerTexture,
  type Shrink,
  strengthOf,
  tileSizeOf,
} from "../../groundDetail";
import { FieldHelp } from "./Help";
import { PathField } from "./PathField";

/**
 * The four detail textures, the close up texture (#6089) and the author's own
 * whole map images (#6090) the Write ground detail button writes.
 */
export function GroundDetailSection({
  value,
  onChange,
  errors,
  closeUpError,
  foreign,
  defaultPath,
  disabled,
}: {
  value: GroundDetail;
  onChange: (next: GroundDetail) => void;
  /** Why each layer's own file will not be written, null where it will. */
  errors: (string | null)[];
  closeUpError: string | null;
  /** The map's own splat textures, which are never replaced. */
  foreign: string[];
  defaultPath?: string;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  const options: { value: LayerTexture; label: string }[] = [
    { value: "rock", label: t({ message: "Rock", context: "ground texture" }) },
    { value: "pebbles", label: t`Pebbles` },
    { value: "ground", label: t`Ground` },
    { value: "shore", label: t`Shore` },
    { value: "file", label: t`Own file` },
  ];
  const channels = [
    t`Red channel`,
    t`Green channel`,
    t`Blue channel`,
    t`Alpha channel`,
  ];
  const setLayer = (i: number, part: Partial<GroundLayer>) =>
    onChange({
      ...value,
      layers: value.layers.map((l, j) => (i === j ? { ...l, ...part } : l)),
    });
  const own = foreign.join(", ");
  const sizes: { value: Shrink; label: string }[] = [
    { value: "full", label: t`Full size` },
    { value: "half", label: t`Half` },
    { value: "quarter", label: t`Quarter` },
  ];
  const picture = (
    key: "distribution" | "detailNormals" | "specular",
    label: string,
    help: ReactNode,
  ) => {
    const chosen = value[key];
    const set = (part: Partial<GroundPicture>) =>
      onChange({ ...value, [key]: { ...chosen, ...part } });
    return (
      <div className="space-y-2">
        <PathField
          label={label}
          help={
            <FieldHelp label={label}>
              <p>{help}</p>
            </FieldHelp>
          }
          value={chosen.file}
          onChange={(file) => set({ file })}
          disabled={disabled}
          filters={[
            {
              name: t`Images`,
              extensions: ["png", "bmp", "tga", "dds", "jpg", "jpeg", "tif"],
            },
          ]}
          defaultPath={defaultPath}
          preview
        />
        {chosen.file && (
          <Field label={t`Make smaller`}>
            <OptionSelect
              value={chosen.shrink}
              onValueChange={(v) => set({ shrink: v as Shrink })}
              disabled={disabled}
              options={sizes}
            />
          </Field>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-1.5 text-sm font-medium">
        <Trans>Detail textures</Trans>
        <FieldHelp label={t`Detail textures`}>
          <p>
            <Trans>
              Small textures repeated over the ground to sharpen it up close.
              The distribution image's red, green, blue and alpha say where each
              one shows. coilbox draws it from the heightmap: rock on cliffs,
              pebbles on slopes, ground on the flats and shore by the water.
              Ground is grass, sand or snow, picked from the colour of your
              texture. A file of your own needs a normal map in red, green and
              blue and brightness in alpha.
            </Trans>
          </p>
        </FieldHelp>
      </div>
      {own && (
        <p className="break-words text-sm text-destructive">
          <Trans>
            This map names its own detail textures ({own}), so they are kept.
          </Trans>
        </p>
      )}
      {value.layers.map((layer, i) => (
        <fieldset
          // biome-ignore lint/suspicious/noArrayIndexKey: there are always four, and the channel is the place
          key={i}
          className="space-y-2 rounded-md border border-border p-3"
        >
          <legend className="px-1 text-xs text-muted-foreground">
            {channels[i]}
          </legend>
          <Field label={t`Texture`}>
            <OptionSelect
              value={layer.texture}
              onValueChange={(v) => setLayer(i, { texture: v as LayerTexture })}
              disabled={disabled}
              options={options}
            />
          </Field>
          {layer.texture === "file" && (
            <PathField
              label={t`File`}
              value={layer.file}
              onChange={(file) => setLayer(i, { file })}
              disabled={disabled}
              filters={[
                { name: t`Images`, extensions: ["png", "tga", "dds", "tif"] },
              ]}
              defaultPath={defaultPath}
            />
          )}
          {layer.texture === "file" && errors[i] && (
            <p className="break-words text-sm text-destructive">{errors[i]}</p>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Field label={t`Tile size`} unit={t`elmos`}>
              <Input
                inputMode="decimal"
                value={layer.tileSize}
                placeholder={String(DEFAULT_TILE_SIZE)}
                onChange={(e) => setLayer(i, { tileSize: e.target.value })}
                disabled={disabled}
                aria-invalid={Number.isNaN(tileSizeOf(layer.tileSize))}
              />
            </Field>
            <Field label={t`Strength`}>
              <Input
                inputMode="decimal"
                value={layer.strength}
                placeholder={String(DEFAULT_STRENGTH)}
                onChange={(e) => setLayer(i, { strength: e.target.value })}
                disabled={disabled}
                aria-invalid={Number.isNaN(strengthOf(layer.strength))}
              />
            </Field>
          </div>
          {Number.isNaN(tileSizeOf(layer.tileSize)) && (
            <p className="text-sm text-destructive">
              <Trans>A tile size is a number above 0.</Trans>
            </p>
          )}
          {Number.isNaN(strengthOf(layer.strength)) && (
            <p className="text-sm text-destructive">
              <Trans>A strength is a number of 0 or more.</Trans>
            </p>
          )}
        </fieldset>
      ))}
      <PathField
        label={t`Close up texture`}
        help={
          <FieldHelp label={t`Close up texture`}>
            <p>
              <Trans>
                One grey texture blended over the whole ground. The engine draws
                it only when it is not drawing the four detail textures above.
              </Trans>
            </p>
          </FieldHelp>
        }
        value={value.closeUp}
        onChange={(closeUp) => onChange({ ...value, closeUp })}
        disabled={disabled}
        filters={[
          {
            name: t`Images`,
            extensions: ["png", "bmp", "tga", "dds", "jpg", "jpeg", "tif"],
          },
        ]}
        defaultPath={defaultPath}
        preview
      />
      {closeUpError && (
        <p className="break-words text-sm text-destructive">{closeUpError}</p>
      )}
      {picture(
        "distribution",
        t`Detail distribution`,
        <Trans>
          An image over the whole map whose red, green, blue and alpha say where
          each of the four detail textures shows. It takes the place of the one
          coilbox draws from the heightmap.
        </Trans>,
      )}
      {picture(
        "detailNormals",
        t`Normal map for the whole map`,
        <Trans>
          A normal map over the whole map, which makes flat ground look bumpy
          under the sun. Alpha says how strongly it shows. It takes the place of
          the one coilbox draws from the heightmap.
        </Trans>,
      )}
      {picture(
        "specular",
        t`Specular map`,
        <Trans>
          How shiny each part of the ground is, with alpha saying how tight the
          shine is. The 3D view does not draw it.
        </Trans>,
      )}
    </div>
  );
}
