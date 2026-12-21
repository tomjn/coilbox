import { t } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { open } from "@tauri-apps/plugin-dialog";
import { Loader2, MapPlus, PencilRuler } from "lucide-react";
import { useState } from "react";
import { describeError } from "@/i18n/uiError";
import {
  type HandmadeMapRef,
  handmadeMapRefFor,
} from "../../../challenge/mapRef";
import type { HandmadeMapError } from "../../../conquest/handmade/errors";
import {
  type HandmadeMapSource,
  loadHandmadeMap,
} from "../../../conquest/handmade/library";
import { useHandmadeMaps } from "../../../conquest/handmade/useHandmadeMaps";
import { ImportMapForm } from "../../../conquest/pages/components/ImportMapForm";
import { MapErrorList } from "../../../conquest/pages/components/MapErrorList";
import { ErrorBanner } from "../../../content/pages/components/states";

function sourceLabel(source: HandmadeMapSource): string {
  if (source === "imported") return t`Imported`;
  return source === "bundled" ? t`Bundled` : t`From the game`;
}

/** Why a map could not be picked. */
interface Failure {
  message: string;
  errors?: HandmadeMapError[];
}

/** The library's hand-made maps, to put a campaign on one, and a zip import. */
export function HandmadeMapPicker({
  onPick,
  onCustomMap,
}: {
  onPick: (map: HandmadeMapRef) => void;
  /** Make a map in the editor instead. Absent when the editor is hidden. */
  onCustomMap?: () => void;
}) {
  const { t } = useLingui();
  const { maps, loading, savedLoading, error, archiveError } =
    useHandmadeMaps();
  const [zipPath, setZipPath] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);

  // The reference is written from the map as its reader gives it, so the map is
  // read before it is picked.
  const pick = async (id: string) => {
    setReading(id);
    setFailure(null);
    const failed = t`The map could not be read.`;
    try {
      const result = await loadHandmadeMap(id);
      if (result.ok) onPick(handmadeMapRefFor(result.doc));
      else setFailure({ message: failed, errors: result.errors });
    } catch (e) {
      setFailure({ message: `${failed} ${describeError(e)}` });
    }
    setReading(null);
  };

  const importZip = async () => {
    const path = await open({
      title: t`Import map`,
      multiple: false,
      filters: [{ name: t`Hand-made map`, extensions: ["zip"] }],
    });
    if (typeof path !== "string") return;
    setFailure(null);
    setZipPath(path);
  };

  if (zipPath !== null) {
    return (
      <ImportMapForm
        key={zipPath}
        zipPath={zipPath}
        openLabel={<Trans>Use this map</Trans>}
        onClose={() => setZipPath(null)}
        onOpenMap={(id) => {
          setZipPath(null);
          void pick(id);
        }}
      />
    );
  }

  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          className="gap-1.5"
          onClick={() => void importZip()}
        >
          <MapPlus className="size-4" aria-hidden /> <Trans>Import map</Trans>
        </Button>
        {onCustomMap && (
          <Button variant="outline" className="gap-1.5" onClick={onCustomMap}>
            <PencilRuler className="size-4" aria-hidden />{" "}
            <Trans>Custom map</Trans>
          </Button>
        )}
      </div>
      {error && (
        <ErrorBanner
          message={t`The hand-made maps could not be listed. ${error}`}
        />
      )}
      {archiveError && (
        <ErrorBanner
          message={t`The installed games could not be searched for maps they carry, so none is listed. ${archiveError}`}
        />
      )}
      {failure && <ErrorBanner message={failure.message} />}
      {failure?.errors && <MapErrorList errors={failure.errors} />}
      {maps.length > 0 && (
        <ul className="flex flex-col gap-2">
          {maps.map((map) => (
            <li key={map.id}>
              <button
                type="button"
                disabled={reading !== null}
                onClick={() => void pick(map.id)}
                className="flex w-full items-center justify-between gap-2 rounded-lg border border-border/50 bg-card p-3 text-left text-sm hover:border-border hover:bg-accent/50 disabled:opacity-50"
              >
                <span className="min-w-0 truncate font-medium">
                  {map.title}
                </span>
                <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                  {reading === map.id && (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  )}
                  {sourceLabel(map.source)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {savedLoading || loading ? (
        <p
          role="status"
          className="flex items-center gap-2 text-sm text-muted-foreground"
        >
          <Loader2 className="size-4 animate-spin" aria-hidden />
          <Trans>Searching your installed games for maps they carry.</Trans>
        </p>
      ) : (
        maps.length === 0 &&
        !error && (
          <p className="text-sm text-muted-foreground">
            <Trans>No hand-made maps yet.</Trans>
          </p>
        )
      )}
    </div>
  );
}
