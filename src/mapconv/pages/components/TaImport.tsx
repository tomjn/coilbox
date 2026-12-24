import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Input } from "@picoframe/frame";
import { Check, ImageOff, Loader2, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { HelpPopover } from "@/components/HelpPopover";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { mapconvThumbUrl } from "@/lib/assetUrl";
import { errorText } from "@/lib/helpers";
import {
  mcListTaMaps,
  type TaFit,
  type TaImportProgress,
  type TaListing,
  type TaMap,
} from "../../bindings";

/** A map's name as a folder name can hold it. The engine loads no path with
 * two dots in a row. */
export function folderName(name: string): string {
  return name
    .replace(/[<>:"/\\|?*]/g, "")
    .replace(/\.{2,}/g, ".")
    .trim()
    .replace(/[. ]+$/, "");
}

/** The maps of the folder, read again when it or `games` changes. `games` are
 * the folders to look for the game in when the folder holds only maps. */
export function useTaMaps(folder: string, games: string[]) {
  const [read, setRead] = useState<{
    key: string;
    listing?: TaListing;
    error?: string;
  }>({ key: "" });
  const key = [folder, ...games].join("\u0000");
  useEffect(() => {
    if (!folder) return;
    // An answer for a folder the author has since changed is dropped.
    let live = true;
    const [, ...games] = key.split("\u0000");
    setRead({ key });
    mcListTaMaps({ folder, games }).then(
      (listing) => {
        if (live) setRead({ key, listing });
      },
      (e) => {
        if (live) setRead({ key, error: errorText(e) });
      },
    );
    return () => {
      live = false;
    };
  }, [folder, key]);
  const current = folder !== "" && read.key === key ? read : undefined;
  return {
    listing: current?.listing,
    error: current?.error,
    loading: folder !== "" && !current?.listing && !current?.error,
  };
}

export function TaFitField({
  map,
  value,
  onChange,
  disabled,
}: {
  map: TaMap;
  value: TaFit;
  onChange: (fit: TaFit) => void;
  disabled: boolean;
}) {
  const { t } = useLingui();
  const choices = [
    ...(map.crop
      ? [
          {
            value: "crop",
            label: t`Crop, ${map.crop[0]} by ${map.crop[1]}`,
          },
        ]
      : []),
    { value: "pad", label: t`Pad, ${map.pad[0]} by ${map.pad[1]}` },
  ];
  return (
    <div>
      <div className="mb-1 flex items-center gap-1 text-sm font-medium leading-none">
        <span>
          <Trans>Fit</Trans>
        </span>
        <HelpPopover label={t`About fitting the map`}>
          <p>
            <Trans>
              Each side of a Recoil map must be a multiple of 1024 pixels, or 2
              map size units, so this map has to change size.
            </Trans>
          </p>
          {map.crop && (
            <p>
              <Trans>
                Crop makes the map smaller. Anything on the ground it cuts off
                is lost, such as a start position, metal or trees.
              </Trans>
            </p>
          )}
          <p>
            <Trans>
              Pad makes the map larger by mirroring the ground at its edges.
              Nothing is lost, but the map gains ground the original never had.
            </Trans>
          </p>
          <p>
            <Trans>
              The last 32 pixels on the right and 128 at the bottom, which the
              original game never showed, are not kept either way.
            </Trans>
          </p>
        </HelpPopover>
      </div>
      <RadioGroup
        value={value}
        onValueChange={(v) => onChange(v as TaFit)}
        disabled={disabled}
        className="flex flex-wrap gap-4"
        aria-label={t`Fit`}
      >
        {choices.map((choice) => (
          <Label key={choice.value} className="py-1 font-normal">
            <RadioGroupItem value={choice.value} />
            {choice.label}
          </Label>
        ))}
      </RadioGroup>
    </div>
  );
}

export function TaImportProgressBar({
  progress,
}: {
  progress: TaImportProgress;
}) {
  const { t } = useLingui();
  const label =
    progress.stage === "read" ? t`Reading the map…` : t`Writing the ground…`;
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <Progress
        value={progress.stage === "read" ? null : progress.done * 100}
        aria-label={label}
      />
    </div>
  );
}

/** The searchable list of a folder's maps, styled as `MapPickerGrid`. */
export function TaMapList({
  folder,
  maps,
  selected,
  onSelect,
  disabled,
}: {
  folder: string;
  maps: ReturnType<typeof useTaMaps>;
  selected: TaMap | null;
  onSelect: (map: TaMap) => void;
  disabled: boolean;
}) {
  const { t } = useLingui();
  const [query, setQuery] = useState("");
  const all = maps.listing?.maps ?? [];
  const found = all.filter((m) =>
    m.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const count = all.length;
  const unread = maps.listing?.unread ?? 0;
  const reason = maps.listing?.reason;
  const note = "px-5 py-8 text-center text-sm text-muted-foreground";

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col border-l border-border/60">
      {count > 0 && (
        <div className="relative mx-5 mb-1 mt-4">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={plural(count, {
              one: "Search # map…",
              other: "Search # maps…",
            })}
            aria-label={t`Search maps`}
            className="pl-9"
          />
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!folder && (
          <p className={note}>
            <Trans>
              Pick the folder Total Annihilation or TA: Kingdoms is installed
              in.
            </Trans>
          </p>
        )}
        {maps.loading && (
          <p
            role="status"
            className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground"
          >
            <Loader2 className="size-4 animate-spin" aria-hidden />
            <Trans>Reading maps…</Trans>
          </p>
        )}
        {maps.error && (
          <p role="alert" className="px-5 py-8 text-sm text-destructive">
            {maps.error}
          </p>
        )}
        {maps.listing && count === 0 && (
          <p className={note}>
            <Trans>
              There are no Total Annihilation or TA: Kingdoms maps in {folder}.
            </Trans>
          </p>
        )}
        {count > 0 && found.length === 0 && (
          <p className={note}>
            <Trans>No maps match "{query}".</Trans>
          </p>
        )}
        {unread > 0 && (
          <p className="px-5 pt-3 text-xs text-muted-foreground">
            {plural(unread, {
              one: "# map could not be read.",
              other: "# maps could not be read.",
            })}{" "}
            {reason}
          </p>
        )}
        <div className="grid grid-cols-3 content-start gap-3 px-5 py-4">
          {found.map((m) => {
            const width = Number(m.width.toFixed(1));
            const height = Number(m.height.toFixed(1));
            const players = m.players;
            const name = m.name;
            // Two mission archives can hold the same path.
            const chosen =
              selected?.path === m.path && selected.archive === m.archive;
            return (
              <button
                key={`${m.archive}:${m.path}`}
                type="button"
                onClick={() => onSelect(m)}
                disabled={disabled}
                aria-pressed={chosen}
                className="flex flex-col overflow-hidden rounded-lg border border-border/50 bg-card text-left transition-colors hover:border-border hover:bg-accent/50 hover:shadow-md focus-visible:border-primary focus-visible:outline-none"
              >
                <div className="relative flex aspect-square items-center justify-center overflow-hidden bg-muted/40">
                  {chosen && (
                    <div
                      className="absolute right-2 top-2 z-10 flex size-6 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-sm ring-2 ring-background"
                      aria-hidden
                    >
                      <Check className="size-4" />
                    </div>
                  )}
                  {m.thumb ? (
                    <img
                      src={mapconvThumbUrl(m.thumb)}
                      alt={t`Minimap of ${name}`}
                      loading="lazy"
                      className="size-full object-contain"
                    />
                  ) : (
                    <ImageOff className="size-6 text-muted-foreground" />
                  )}
                </div>
                <div className="px-2.5 py-2">
                  <span className="line-clamp-2 block text-xs font-medium">
                    {m.name}
                  </span>
                  <div className="mt-0.5 flex flex-col text-[11px] text-muted-foreground">
                    <span>
                      <Trans>
                        {width} by {height}
                      </Trans>
                    </span>
                    {players && (
                      <span>
                        <Trans>Players: {players}</Trans>
                      </span>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
