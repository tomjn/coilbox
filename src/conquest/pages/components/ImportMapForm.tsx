import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { ErrorBanner } from "../../../content/pages/components/states";
import {
  type HandmadeImportResult,
  importHandmadeMap,
} from "../../handmade/library";
import { refreshHandmadeMaps } from "../../handmade/useHandmadeMaps";
import { MapErrorList } from "./MapErrorList";

/**
 * Import a hand-made map from a zip and say how it went. The import starts as
 * the drawer opens. A map that is already installed is replaced only after the
 * player agrees, and a map the reader refuses lists every reason.
 */
export function ImportMapForm({
  zipPath,
  onClose,
  onOpenMap,
  openLabel,
}: {
  zipPath: string;
  onClose: () => void;
  onOpenMap: (id: string) => void;
  /** What the button that hands the imported map to `onOpenMap` says, for a
   * caller that does something other than open it. */
  openLabel?: ReactNode;
}) {
  const { t } = useLingui();
  /** Null while an import is running. */
  const [result, setResult] = useState<HandmadeImportResult | null>(null);
  const run = useCallback(
    async (replace: boolean) => {
      setResult(null);
      const next = await importHandmadeMap(zipPath, { replace });
      // The list changes on an install, and on a failed read after one.
      if (next.status !== "exists") {
        await refreshHandmadeMaps().catch(() => {});
      }
      setResult(next);
    },
    [zipPath],
  );
  // Once per drawer, so a second effect run cannot import the zip twice.
  const started = useRef(false);
  const importedTitle = result?.status === "imported" ? result.doc.title : "";
  const skipped = result?.status === "imported" ? result.skipped : 0;
  const existingTitle = result?.status === "exists" ? result.title : "";
  const refusal = result?.status === "refused" ? result.message : "";
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    run(false);
  }, [run]);

  return (
    <div className="flex flex-col gap-4 p-4">
      {result === null && (
        <p className="text-sm text-muted-foreground">
          <Trans>Importing the map…</Trans>
        </p>
      )}
      {result?.status === "imported" && (
        <>
          <p className="text-sm">
            <Trans>
              "{importedTitle}" is imported and listed on the Conquest page.
            </Trans>
          </p>
          {result.skipped > 0 && (
            <p className="text-sm text-muted-foreground">
              {plural(skipped, {
                one: "# file in the zip was left out, because a map does not use it.",
                other:
                  "# files in the zip were left out, because a map does not use them.",
              })}
            </p>
          )}
          {result.warnings && <MapErrorList errors={result.warnings} />}
          <div className="flex gap-2">
            <Button onClick={() => onOpenMap(result.id)}>
              {openLabel ?? <Trans>Open the map</Trans>}
            </Button>
            <Button variant="outline" onClick={onClose}>
              <Trans>Done</Trans>
            </Button>
          </div>
        </>
      )}
      {result?.status === "exists" && (
        <>
          <p className="text-sm">
            <Trans>
              A map called "{existingTitle}" is already installed. Replace it
              with the one in this zip?
            </Trans>
          </p>
          <p className="text-sm text-muted-foreground">
            <Trans>
              A conquest in progress on it is kept and carries on with the new
              map.
            </Trans>
          </p>
          <div className="flex gap-2">
            <Button onClick={() => run(true)}>
              <Trans>Replace the map</Trans>
            </Button>
            <Button variant="outline" onClick={onClose}>
              <Trans>Keep the installed map</Trans>
            </Button>
          </div>
        </>
      )}
      {result?.status === "invalid" && (
        <>
          <p className="text-sm">
            <Trans>
              The map was not imported. Fix the following in the map folder, zip
              it again and import the new zip.
            </Trans>
          </p>
          <MapErrorList errors={result.errors} />
        </>
      )}
      {result?.status === "refused" && (
        <ErrorBanner message={t`The map was not imported. ${refusal}`} />
      )}
    </div>
  );
}
