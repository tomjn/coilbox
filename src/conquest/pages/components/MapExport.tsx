import { t } from "@lingui/core/macro";
import { save } from "@tauri-apps/plugin-dialog";
import { AlertCircle } from "lucide-react";
import { useCallback, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { describeError } from "@/i18n/uiError";
import type { HandmadeMapError } from "../../handmade/errors";
import {
  exportHandmadeMap,
  loadImportedHandmadeMap,
} from "../../handmade/library";
import { MapErrorList } from "./MapErrorList";

/** Why an export did not happen: the reader's errors, or a failed write. */
export type MapExportFailure = { title: string } & (
  | { errors: HandmadeMapError[] }
  | { message: string }
);

/**
 * Export a hand-made map as a zip. The imported folder is read first, because
 * Import map refuses a map the reader refuses, and only then is the player
 * asked where to save it. `before` runs first, so the editor can finish its last save.
 */
export function useMapExport() {
  const [failure, setFailure] = useState<MapExportFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async (
      map: { id: string; title: string },
      before?: () => Promise<void>,
    ) => {
      const { id, title } = map;
      setFailure(null);
      setBusy(true);
      try {
        await before?.();
        const read = await loadImportedHandmadeMap(id);
        if (!read.ok) {
          setFailure({
            title: t`"${title}" cannot be exported until these problems are fixed.`,
            errors: read.errors,
          });
          return;
        }
        const dest = await save({
          title: t`Export map`,
          defaultPath: `${id}.zip`,
          filters: [{ name: t`Hand-made map`, extensions: ["zip"] }],
        });
        if (!dest) return;
        await exportHandmadeMap(id, dest);
      } catch (e) {
        setFailure({
          title: t`"${title}" was not exported.`,
          message: describeError(e),
        });
      } finally {
        setBusy(false);
      }
    },
    [],
  );
  return { run, busy, failure };
}

export function MapExportFailureBanner({
  failure,
}: {
  failure: MapExportFailure;
}) {
  return (
    <Alert variant="destructive">
      <AlertCircle />
      <AlertTitle>{failure.title}</AlertTitle>
      <AlertDescription className="break-words">
        {"errors" in failure ? (
          <MapErrorList errors={failure.errors} />
        ) : (
          failure.message
        )}
      </AlertDescription>
    </Alert>
  );
}
