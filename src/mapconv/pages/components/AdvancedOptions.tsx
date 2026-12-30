import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { Camera, Loader2 } from "lucide-react";
import { CheckField, Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import type { CompileOpts, HeightFilter } from "../../bindings";
import { type HeightSource, isRawHeightmap } from "../../heightSource";
import { FieldHelp, WIKI } from "./Help";
import { PathField } from "./PathField";

/**
 * The optional `mapcompile` flags, held as strings so empty == omit. The page
 * keeps this and parses it into `CompileOpts` at run time.
 */
export interface AdvancedCompileOpts {
  heightmap: string;
  /** How a heightmap larger than needed is shrunk. */
  heightFilter: HeightFilter;
  metalmap: string;
  typemap: string;
  minimap: string;
  vegmap: string;
  shinemap: string;
  features: string;
  mip1: string;
  mip2: string;
  mip3: string;
  maxh: string;
  minh: string;
  th: string;
  ccount: string;
  noclamp: boolean;
  smooth: boolean;
}

export const defaultAdvanced: AdvancedCompileOpts = {
  heightmap: "",
  heightFilter: "nearest",
  metalmap: "",
  typemap: "",
  minimap: "",
  vegmap: "",
  shinemap: "",
  features: "",
  mip1: "",
  mip2: "",
  mip3: "",
  maxh: "",
  minh: "",
  th: "",
  ccount: "",
  noclamp: false,
  smooth: false,
};

/** The fields that a project's compile options fill in. */
export function advancedOf(o: CompileOpts): AdvancedCompileOpts {
  return {
    heightmap: o.heightmap ?? "",
    heightFilter: o.heightFilter ?? "nearest",
    metalmap: o.metalmap ?? "",
    typemap: o.typemap ?? "",
    minimap: o.minimap ?? "",
    vegmap: o.vegmap ?? "",
    shinemap: o.shinemap ?? "",
    features: o.features ?? "",
    mip1: o.mip1 ?? "",
    mip2: o.mip2 ?? "",
    mip3: o.mip3 ?? "",
    maxh: o.maxh != null ? String(o.maxh) : "",
    minh: o.minh != null ? String(o.minh) : "",
    th: o.th != null ? String(o.th) : "",
    ccount: o.ccount != null ? String(o.ccount) : "",
    noclamp: o.noclamp,
    smooth: o.smooth,
  };
}

interface Props {
  value: AdvancedCompileOpts;
  onChange: (opts: AdvancedCompileOpts) => void;
  disabled?: boolean;
}

/** The file filter every image picker here shares. */
export function useImageFilters() {
  const { t } = useLingui();
  return [
    {
      name: t`Images`,
      extensions: ["png", "bmp", "tga", "jpg", "jpeg", "tif", "tiff"],
    },
  ];
}

/** The heightmap and its shrink filter, for the Terrain section. */
export function HeightmapField({
  value,
  onChange,
  defaultPath,
  disabled,
  source,
}: Props & { defaultPath?: string; source: HeightSource }) {
  const { t } = useLingui();
  const IMAGE_FILTERS = useImageFilters();
  const heightFilters = IMAGE_FILTERS.map((f) => ({
    ...f,
    extensions: [...f.extensions, "raw", "r16"],
  }));
  const shrinking: { value: HeightFilter; label: string }[] = [
    { value: "nearest", label: t`Nearest` },
    { value: "bilinear", label: t`Bilinear` },
    { value: "lanczos", label: t`Lanczos` },
    { value: "median", label: t`Median` },
    { value: "flat", label: t`Flat steps` },
  ];
  return (
    <div className="space-y-2">
      <PathField
        label={t`Heightmap`}
        help={
          <FieldHelp label={t`Heightmap`} href={WIKI.height} option="-h">
            <p>
              <Trans>
                Defines the terrain elevation. A grayscale image where{" "}
                <strong>white is the highest point and black the lowest</strong>
                . Greys are heights in between. It should be{" "}
                <code>(texture ÷ 8) + 1</code> pixels on each side (e.g. an
                8192px texture needs a 1025px heightmap).
              </Trans>{" "}
              <Trans>
                A larger image is shrunk to that size. A <code>.raw</code> or{" "}
                <code>.r16</code> file of 16 bit values, low byte first, must be
                exactly that size.
              </Trans>
            </p>
          </FieldHelp>
        }
        value={value.heightmap}
        onChange={(v) => onChange({ ...value, heightmap: v })}
        disabled={disabled}
        filters={heightFilters}
        defaultPath={defaultPath}
        preview
        // A raw file has no picture of its own, so the converted one is shown.
        previewPath={
          isRawHeightmap(value.heightmap) ? (source.path ?? null) : undefined
        }
      />
      {source.shrunk && (
        <Field label={t`Shrink with`}>
          <OptionSelect
            value={value.heightFilter}
            onValueChange={(v) =>
              onChange({ ...value, heightFilter: v as HeightFilter })
            }
            options={shrinking}
            disabled={disabled}
            ariaLabel={t`Shrink with`}
          />
        </Field>
      )}
      {source.eightBit && (
        <p role="status" className="text-xs text-amber-600 dark:text-amber-400">
          <Trans>
            This is an 8-bit image, so the ground will show steps. Export it as
            16-bit.
          </Trans>
        </p>
      )}
      {source.error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {source.error}
        </p>
      )}
    </div>
  );
}

/** The metal map, for the Metal section. */
export function MetalmapField({
  value,
  onChange,
  defaultPath,
  disabled,
  fromSpots = false,
}: Props & {
  defaultPath?: string;
  /** The compile draws the metal map from the placed spots instead. */
  fromSpots?: boolean;
}) {
  const { t } = useLingui();
  const IMAGE_FILTERS = useImageFilters();
  return (
    <PathField
      label={t`Metal map`}
      help={
        <FieldHelp label={t`Metal map`} href={WIKI.metal} option="-m">
          <p>
            <Trans>
              Marks where reclaimable/extractable metal is. The{" "}
              <strong>red channel</strong> sets metal density (brighter red =
              more); paint small red spots where you want metal spots in game.
            </Trans>
          </p>
        </FieldHelp>
      }
      value={fromSpots ? "" : value.metalmap}
      placeholder={fromSpots ? t`from the placed spots` : undefined}
      onChange={(v) => onChange({ ...value, metalmap: v })}
      disabled={disabled || fromSpots}
      filters={IMAGE_FILTERS}
      defaultPath={defaultPath}
      preview
    />
  );
}

/** Making the minimap from the 3D view, offered under the Minimap field. */
export interface MinimapRender {
  /** Why it cannot be made now, shown on the button. */
  unavailable?: string;
  busy: boolean;
  error: string | null;
  withFeatures: boolean;
  onWithFeatures: (withFeatures: boolean) => void;
  onMake: () => void;
  /** Moves each time the file is made, so its thumbnail is read again. */
  made: number;
}

/** The minimap, for the Ground texture section. */
export function MinimapField({
  value,
  onChange,
  defaultPath,
  disabled,
  render,
}: Props & { defaultPath?: string; render: MinimapRender }) {
  const { t } = useLingui();
  const IMAGE_FILTERS = useImageFilters();
  return (
    <div className="space-y-2">
      <PathField
        key={render.made}
        label={t`Minimap`}
        help={
          <FieldHelp label={t`Minimap`} href={WIKI.minimap} option="-minimap">
            <p>
              <Trans>
                The low-resolution overview image players see in the lobby and
                the in-game minimap. If omitted, one is made from the texture.
              </Trans>
            </p>
          </FieldHelp>
        }
        value={value.minimap}
        onChange={(v) => onChange({ ...value, minimap: v })}
        disabled={disabled}
        filters={IMAGE_FILTERS}
        defaultPath={defaultPath}
        preview
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          onClick={render.onMake}
          disabled={disabled || render.busy || !!render.unavailable}
          title={render.unavailable}
        >
          {render.busy ? <Loader2 className="animate-spin" /> : <Camera />}{" "}
          <Trans>Make from the 3D view</Trans>
        </Button>
        <CheckField
          label={t`With features`}
          checked={render.withFeatures}
          onChange={render.onWithFeatures}
        />
      </div>
      {render.error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {render.error}
        </p>
      )}
    </div>
  );
}

/**
 * The type map, vegetation map and features file. Fully controlled: edits flow
 * straight back to the page's `advanced` state through `onChange`.
 */
export function SourceMapsOptions({
  value,
  onChange,
  defaultPath,
  disabled,
  featuresFromDoc = false,
}: Props & {
  defaultPath?: string;
  /** The placed features are written into the map file, so the features file
   *  field is off and says where the features come from. */
  featuresFromDoc?: false | "smf" | "lua";
}) {
  const { t } = useLingui();
  const set = (p: Partial<AdvancedCompileOpts>) => onChange({ ...value, ...p });
  const IMAGE_FILTERS = useImageFilters();

  return (
    <div className="space-y-4">
      <PathField
        label={t`Type map`}
        help={
          <FieldHelp label={t`Type map`} href={WIKI.terraintype} option="-z">
            <p>
              <Trans>
                Assigns a terrain type per pixel (each pixel value is an index
                into the map's terrain types, which set speed/hardness for
                units).
              </Trans>
            </p>
          </FieldHelp>
        }
        value={value.typemap}
        onChange={(v) => set({ typemap: v })}
        disabled={disabled}
        filters={IMAGE_FILTERS}
        defaultPath={defaultPath}
        preview
      />
      <PathField
        label={t`Vegetation map`}
        help={
          <FieldHelp label={t`Vegetation map`} href={WIKI.grass} option="-v">
            <p>
              <Trans>
                Controls where engine grass/vegetation grows. A grayscale image
                where brighter = denser grass.
              </Trans>
            </p>
          </FieldHelp>
        }
        value={value.vegmap}
        onChange={(v) => set({ vegmap: v })}
        disabled={disabled}
        filters={IMAGE_FILTERS}
        defaultPath={defaultPath}
        preview
      />
      <PathField
        label={t`Shine map`}
        help={
          <FieldHelp label={t`Shine map`}>
            <p>
              <Trans>
                Where the ground shines like metal. White shines most, and black
                does not shine.
              </Trans>
            </p>
          </FieldHelp>
        }
        value={value.shinemap}
        onChange={(v) => set({ shinemap: v })}
        disabled={disabled}
        filters={IMAGE_FILTERS}
        defaultPath={defaultPath}
        preview
      />
      <PathField
        label={t`Features file`}
        help={
          <FieldHelp
            label={t`Features file`}
            href={WIKI.features}
            option="-features"
          >
            <p>
              <Trans>
                Places map features (trees, rocks, wreckage). A text file with
                one feature per line:{" "}
                <code>[tdfname] [x] [y] [z] [rotation]</code>, where tdfname is
                the feature's definition name.
              </Trans>
            </p>
          </FieldHelp>
        }
        value={featuresFromDoc ? "" : value.features}
        placeholder={
          featuresFromDoc === "smf"
            ? t`from the placed features`
            : featuresFromDoc === "lua"
              ? t`none, Lua places the features`
              : undefined
        }
        onChange={(v) => set({ features: v })}
        disabled={disabled || !!featuresFromDoc}
        defaultPath={defaultPath}
      />
    </div>
  );
}

/**
 * Images for the texture's mip levels 1 to 3, what the ground shows from
 * further away. A level left empty is shrunk from the level above it.
 */
export function MipTextureOptions({
  value,
  onChange,
  defaultPath,
  disabled,
}: Props & { defaultPath?: string }) {
  const { t } = useLingui();
  const set = (p: Partial<AdvancedCompileOpts>) => onChange({ ...value, ...p });
  const IMAGE_FILTERS = useImageFilters();
  const help = (
    <FieldHelp label={t`Mip levels`} option="-mip1, -mip2, -mip3">
      <p>
        <Trans>
          The engine draws distant ground from smaller copies of the texture. An
          image here replaces one of those copies, so the ground can look
          different from far away. Any size works, it is scaled to fit. A level
          left empty is shrunk from the level above it.
        </Trans>
      </p>
    </FieldHelp>
  );
  const levels = [
    { key: "mip1", label: t`Mip 1, half size`, help },
    { key: "mip2", label: t`Mip 2, a quarter`, help: undefined },
    { key: "mip3", label: t`Mip 3, an eighth`, help: undefined },
  ] as const;

  return (
    <div className="space-y-4">
      {levels.map((l) => (
        <PathField
          key={l.key}
          label={l.label}
          help={l.help}
          value={value[l.key]}
          onChange={(v) => set({ [l.key]: v })}
          disabled={disabled}
          filters={IMAGE_FILTERS}
          defaultPath={defaultPath}
          preview
        />
      ))}
    </div>
  );
}

/** The height range the heightmap's black and white stand for. */
export function HeightRangeOptions({ value, onChange, disabled }: Props) {
  const { t } = useLingui();
  const set = (p: Partial<AdvancedCompileOpts>) => onChange({ ...value, ...p });
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 items-end gap-4">
        <Field
          label={t`Min height`}
          unit={t`elmos`}
          help={
            <FieldHelp
              label={t`Min height and Max height`}
              option="-minh, -maxh, -noclamp, -smooth"
            >
              <p>
                <strong className="block">{t`Min height`}</strong>
                <Trans>
                  The in-world height (in elmos) that pure black in the
                  heightmap maps to — the map's lowest point. Below 0 is
                  underwater.
                </Trans>
              </p>
              <p>
                <strong className="block">{t`Max height`}</strong>
                <Trans>
                  The in-world height (in elmos) that pure white maps to — the
                  map's highest point. The gap between min and max sets how
                  steep the terrain is.
                </Trans>
              </p>
              <p>
                <Trans>
                  Compile stretches the heightmap, so that its darkest point is
                  at Min height and its brightest at Max height. Disable height
                  clamping turns that off. Then a heightmap that does not go
                  from black to white loses precision.
                </Trans>
              </p>
            </FieldHelp>
          }
        >
          <Input
            type="number"
            value={value.minh}
            onChange={(e) => set({ minh: e.target.value })}
            disabled={disabled}
            placeholder="0"
          />
        </Field>
        <Field label={t`Max height`} unit={t`elmos`}>
          <Input
            type="number"
            value={value.maxh}
            onChange={(e) => set({ maxh: e.target.value })}
            disabled={disabled}
            placeholder="1"
          />
        </Field>
      </div>
      <CheckField
        label={t`Disable height clamping`}
        checked={value.noclamp}
        onChange={(v) => set({ noclamp: v })}
      />
      <CheckField
        label={t`Smooth the heights`}
        checked={value.smooth}
        onChange={(v) => set({ smooth: v })}
        disabled={disabled}
      />
    </div>
  );
}

/** How hard mapcompile works to match tiles in the `.smt`. */
export function CompressionOptions({
  value,
  onChange,
  disabled,
  keepsSquares,
  hasTones,
}: Props & { keepsSquares: boolean; hasTones: boolean }) {
  const { t } = useLingui();
  // What Compile uses for an empty field.
  const count = hasTones && !Number(value.th) ? "8" : "64";
  const threshold = keepsSquares ? "0" : "0.8";
  const set = (p: Partial<AdvancedCompileOpts>) => onChange({ ...value, ...p });
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 items-end gap-4">
        <Field
          label={t`Threshold`}
          help={
            <FieldHelp label={t`Threshold`} option="-th">
              <p>
                <Trans>
                  How different two squares of the ground can be before the
                  compiler stops using one for both. At 0 it does that only for
                  squares that are exactly alike.
                </Trans>
              </p>
            </FieldHelp>
          }
        >
          <Input
            type="number"
            step="0.1"
            value={value.th}
            onChange={(e) => set({ th: e.target.value })}
            disabled={disabled}
            placeholder={threshold}
          />
        </Field>
        <Field label={t`Compare count`}>
          <Input
            type="number"
            min={1}
            value={value.ccount}
            onChange={(e) => set({ ccount: e.target.value })}
            disabled={disabled}
            placeholder={count}
          />
        </Field>
      </div>
    </div>
  );
}
