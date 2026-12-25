import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { Camera, Loader2 } from "lucide-react";
import { CheckField, Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import type { HeightFilter } from "../../bindings";
import { type HeightSource, isRawHeightmap } from "../../heightSource";
import { HelpTip, LearnMore, WIKI } from "./Help";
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

interface Props {
  value: AdvancedCompileOpts;
  onChange: (opts: AdvancedCompileOpts) => void;
  disabled?: boolean;
}

/** The file filter every image picker here shares. */
function useImageFilters() {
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
  const heightFilters = [
    ...IMAGE_FILTERS.map((f) => ({
      ...f,
      extensions: [...f.extensions, "raw", "r16"],
    })),
  ];
  const shrinking: { value: HeightFilter; label: string }[] = [
    { value: "nearest", label: t`Nearest` },
    { value: "bilinear", label: t`Bilinear` },
    { value: "lanczos", label: t`Lanczos` },
    { value: "median", label: t`Median` },
    { value: "flat", label: t`Flat steps` },
  ];
  const field = (
    <PathField
      label={t`Heightmap (-h)`}
      hint={t`grayscale; white = high, black = low`}
      help={
        <HelpTip>
          <span>
            <Trans>
              Defines the terrain elevation. A grayscale image where{" "}
              <strong>white is the highest point and black the lowest</strong>.
              Greys are heights in between. It should be{" "}
              <code>(texture ÷ 8) + 1</code> pixels on each side (e.g. an 8192px
              texture needs a 1025px heightmap).
            </Trans>{" "}
            <Trans>
              A larger image is shrunk to that size. A <code>.raw</code> or{" "}
              <code>.r16</code> file of 16 bit values, low byte first, must be
              exactly that size.
            </Trans>
          </span>
        </HelpTip>
      }
      learnMore={<LearnMore href={WIKI.height} />}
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
  );
  return (
    <div className="space-y-2">
      {field}
      {source.shrunk && (
        <Field label={t`Filter`} hint={t`how the larger heightmap is shrunk`}>
          <OptionSelect
            value={value.heightFilter}
            onValueChange={(v) =>
              onChange({ ...value, heightFilter: v as HeightFilter })
            }
            options={shrinking}
            disabled={disabled}
            ariaLabel={t`Filter`}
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
      label={t`Metal map (-m)`}
      hint={t`red channel marks metal deposits`}
      help={
        <HelpTip>
          <span>
            <Trans>
              Marks where reclaimable/extractable metal is. The{" "}
              <strong>red channel</strong> sets metal density (brighter red =
              more); paint small red spots where you want metal spots in game.
            </Trans>
          </span>
        </HelpTip>
      }
      learnMore={<LearnMore href={WIKI.metal} />}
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
        label={t`Minimap (-minimap)`}
        hint={t`the small overview image shown in-lobby and in-game`}
        help={
          <HelpTip>
            <span>
              <Trans>
                The low-resolution overview image players see in the lobby and
                the in-game minimap. If omitted, one is made from the texture.
              </Trans>
            </span>
          </HelpTip>
        }
        learnMore={<LearnMore href={WIKI.minimap} />}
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
        label={t`Type map (-z)`}
        hint={t`terrain-type index per pixel`}
        help={
          <HelpTip>
            <span>
              <Trans>
                Assigns a terrain type per pixel (each pixel value is an index
                into the map's terrain types, which set speed/hardness for
                units).
              </Trans>
            </span>
          </HelpTip>
        }
        learnMore={<LearnMore href={WIKI.terraintype} />}
        value={value.typemap}
        onChange={(v) => set({ typemap: v })}
        disabled={disabled}
        filters={IMAGE_FILTERS}
        defaultPath={defaultPath}
        preview
      />
      <PathField
        label={t`Vegetation map (-v)`}
        hint={t`grayscale; brightness = grass density`}
        help={
          <HelpTip>
            <span>
              <Trans>
                Controls where engine grass/vegetation grows. A grayscale image
                where brighter = denser grass.
              </Trans>
            </span>
          </HelpTip>
        }
        learnMore={<LearnMore href={WIKI.grass} />}
        value={value.vegmap}
        onChange={(v) => set({ vegmap: v })}
        disabled={disabled}
        filters={IMAGE_FILTERS}
        defaultPath={defaultPath}
        preview
      />
      <PathField
        label={t`Features file (-features)`}
        hint={t`text file; one feature per line: [tdfname] [x] [y] [z] [rotation]`}
        help={
          <HelpTip>
            <span>
              <Trans>
                Places map features (trees, rocks, wreckage). A text file with
                one feature per line:{" "}
                <code>[tdfname] [x] [y] [z] [rotation]</code>, where tdfname is
                the feature's definition name.
              </Trans>
            </span>
          </HelpTip>
        }
        learnMore={<LearnMore href={WIKI.features} />}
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
    <HelpTip>
      <span>
        <Trans>
          The engine draws distant ground from smaller copies of the texture. An
          image here replaces one of those copies, so the ground can look
          different from far away. Any size works, it is scaled to fit. A level
          left empty is shrunk from the level above it.
        </Trans>
      </span>
    </HelpTip>
  );
  const levels = [
    { key: "mip1", label: t`Mip 1 (-mip1)`, hint: t`half the texture's size` },
    {
      key: "mip2",
      label: t`Mip 2 (-mip2)`,
      hint: t`a quarter of the texture's size`,
    },
    {
      key: "mip3",
      label: t`Mip 3 (-mip3)`,
      hint: t`an eighth of the texture's size`,
    },
  ] as const;

  return (
    <div className="space-y-4">
      {levels.map((l) => (
        <PathField
          key={l.key}
          label={l.label}
          hint={l.hint}
          help={help}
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
      <div className="grid grid-cols-2 gap-4">
        <Field
          label={t`Min height (-minh)`}
          hint={t`world height at black; default 0`}
          help={
            <HelpTip>
              <span>
                <Trans>
                  The in-world height (in map units) that pure black in the
                  heightmap maps to — the map's lowest point. Below 0 is
                  underwater.
                </Trans>
              </span>
            </HelpTip>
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
        <Field
          label={t`Max height (-maxh)`}
          hint={t`world height at white; default 1`}
          help={
            <HelpTip>
              <span>
                <Trans>
                  The in-world height (in map units) that pure white maps to —
                  the map's highest point. The gap between min and max sets how
                  steep the terrain is.
                </Trans>
              </span>
            </HelpTip>
          }
        >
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
        label={t`Disable height clamping (-noclamp)`}
        hint={t`Not recommended; you lose precision. Prefer min/max height instead.`}
        checked={value.noclamp}
        onChange={(v) => set({ noclamp: v })}
      />
    </div>
  );
}

/** How hard mapcompile works to match tiles in the `.smt`. */
export function CompressionOptions({
  value,
  onChange,
  disabled,
  hasTiles,
}: Props & { hasTiles: boolean }) {
  const { t } = useLingui();
  // What Compile uses for an empty field, set for tiles in tile_ground.rs.
  const threshold = hasTiles ? "0" : "0.8";
  const set = (p: Partial<AdvancedCompileOpts>) => onChange({ ...value, ...p });
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <Field
          label={t`Threshold (-th)`}
          hint={t`tile match tolerance; default ${threshold}`}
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
        <Field
          label={t`Compare count (-ccount)`}
          hint={t`tiles to compare in modes 2 & 4; default 64`}
        >
          <Input
            type="number"
            min={1}
            value={value.ccount}
            onChange={(e) => set({ ccount: e.target.value })}
            disabled={disabled}
            placeholder="64"
          />
        </Field>
      </div>
      <CheckField
        label={t`Smooth texture (-smooth)`}
        hint={t`Blur the main texture before compiling.`}
        checked={value.smooth}
        onChange={(v) => set({ smooth: v })}
      />
    </div>
  );
}
