import { Trans, useLingui } from "@lingui/react/macro";
import {
  AlertCircle,
  Gamepad2,
  Info,
  MapPin,
  Mountain,
  Pickaxe,
  Shapes,
  Sun,
  Waves,
} from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import type { MapInfo } from "../../bindings";
import type { DecompileResult } from "../../drafts";
import { fromMapinfoForm, sectionColours } from "../../mapinfoForm";
import {
  GameplayOptions,
  IdentityOptions,
  MetalOptions,
  SkyOptions,
  StartPositionOptions,
  TerrainHardnessField,
  TerrainTypeOptions,
  WaterOptions,
} from "./MapinfoOptions";
import { Section } from "./Section";

type SectionKey =
  | "terrain"
  | "mapinfo"
  | "sky"
  | "water"
  | "gameplay"
  | "metal"
  | "terrainTypes"
  | "starts";

/** Editing stays on the Compile page, so the fields' changes go nowhere. */
const readOnly = () => {};

/**
 * The decompiled map's settings in the Compile page's sections, in its order
 * and with its titles. Without a `mapinfo.lua` only what the `.smf` header
 * says is shown, which is the Terrain section.
 */
export function DecompiledSections({ result }: { result: DecompileResult }) {
  const { t } = useLingui();
  const [open, setOpen] = useState<Partial<Record<SectionKey, boolean>>>({});
  const { settings, mapInfo, appearance } = result;
  if (!settings) return null;
  const { form, error } = settings;
  const value = fromMapinfoForm(form);
  const fields = { value, onChange: readOnly, disabled: true };
  const section = (key: SectionKey) => ({
    open: open[key] ?? false,
    onOpenChange: (next: boolean) => setOpen((s) => ({ ...s, [key]: next })),
  });

  return (
    <>
      {error && (
        <Alert variant="warning" className="p-2.5">
          <AlertCircle size={14} />
          <AlertDescription className="text-xs">
            <p className="break-words">
              <Trans>The map's settings could not be read.</Trans> {error}
            </p>
          </AlertDescription>
        </Alert>
      )}
      {form && (
        <Section title={t`Map info`} icon={Info} {...section("mapinfo")}>
          <IdentityOptions {...fields} outSuffix="" />
        </Section>
      )}
      {(mapInfo || form) && (
        <Section title={t`Terrain`} icon={Mountain} {...section("terrain")}>
          <div className="space-y-4">
            {mapInfo && (
              <MapFacts
                info={mapInfo}
                // The mapinfo.lua range is what the engine uses, over the one
                // baked into the SMF header.
                minHeight={appearance?.minHeight ?? mapInfo.minHeight}
                maxHeight={appearance?.maxHeight ?? mapInfo.maxHeight}
              />
            )}
            {form && <TerrainHardnessField {...fields} />}
          </div>
        </Section>
      )}
      {form && (
        <>
          <Section title={t`Metal`} icon={Pickaxe} {...section("metal")}>
            <MetalOptions {...fields} />
          </Section>
          <Section
            title={t`Start positions (elmos)`}
            icon={MapPin}
            {...section("starts")}
          >
            <StartPositionOptions {...fields} />
          </Section>
          <Section
            title={t`Sky and light`}
            icon={Sun}
            colours={sectionColours(value, "sky")}
            {...section("sky")}
          >
            <SkyOptions {...fields} />
          </Section>
          <Section
            title={t`Water`}
            icon={Waves}
            colours={sectionColours(value, "water")}
            {...section("water")}
          >
            <WaterOptions {...fields} />
          </Section>
          <Section title={t`Gameplay`} icon={Gamepad2} {...section("gameplay")}>
            <GameplayOptions {...fields} />
          </Section>
          <Section
            title={t`Terrain types`}
            icon={Shapes}
            {...section("terrainTypes")}
          >
            <TerrainTypeOptions {...fields} />
          </Section>
        </>
      )}
    </>
  );
}

/** The size of the map from the SMF header, and its height range. */
function MapFacts({
  info,
  minHeight,
  maxHeight,
}: {
  info: MapInfo;
  minHeight: number;
  maxHeight: number;
}) {
  const { t } = useLingui();
  const { mapx, mapy, worldWidth, worldHeight } = info;
  const rows: [string, string][] = [
    [t`Size`, t`${mapx} × ${mapy} squares`],
    [t`World`, t`${worldWidth} × ${worldHeight} elmos`],
    [t`Height`, `${minHeight} → ${maxHeight}`],
  ];
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="font-mono text-xs">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
