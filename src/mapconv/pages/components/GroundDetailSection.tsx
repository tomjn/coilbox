import { Trans, useLingui } from "@lingui/react/macro";
import { Input } from "@picoframe/frame";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import {
  DEFAULT_STRENGTH,
  DEFAULT_TILE_SIZE,
  type GroundDetail,
  type GroundLayer,
  type LayerTexture,
  strengthOf,
  tileSizeOf,
} from "../../groundDetail";
import { HelpTip } from "./Help";
import { PathField } from "./PathField";

/**
 * The four detail textures and the close up texture the Write ground detail
 * button writes (#6089).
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
    { value: "rock", label: t`Rock` },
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

  return (
    <div className="space-y-4">
      <p className="flex items-center gap-1.5 text-sm font-medium">
        <Trans>Detail textures</Trans>
        <HelpTip>
          <span>
            <Trans>
              Small textures repeated over the ground to sharpen it up close.
              The distribution image's red, green, blue and alpha say where each
              one shows. coilbox draws it from the heightmap: rock on cliffs,
              pebbles on slopes, ground on the flats and shore by the water.
              Ground is grass, sand or snow, picked from the colour of your
              texture. A file of your own needs a normal map in red, green and
              blue and brightness in alpha.
            </Trans>
          </span>
        </HelpTip>
      </p>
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
            <Field label={t`Tile size (elmos)`}>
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
          <HelpTip>
            <span>
              <Trans>
                One grey texture blended over the whole ground. The engine draws
                it only when it is not drawing the four detail textures above.
              </Trans>
            </span>
          </HelpTip>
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
    </div>
  );
}
