import { Trans } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { AlertCircle } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";

/**
 * What could not be read of the project. It stands at the top of the settings, or
 * above the map while they are hidden, because Compile can be off until it is
 * mended.
 */
export function SettingsNotices({
  docError,
  onReadAgain,
  mapinfoError,
}: {
  /** What is wrong with the map document. */
  docError: string | null;
  /** Reads the document again. Left out while it has been read. */
  onReadAgain?: () => void;
  /** Why the map's own settings could not be read. */
  mapinfoError: string | null;
}) {
  return (
    <>
      {docError && (
        <Alert variant="warning" className="p-2.5">
          <AlertCircle size={14} />
          <AlertDescription className="text-xs">
            <p className="break-words">{docError}</p>
            {onReadAgain && (
              <Button
                size="sm"
                variant="outline"
                className="mt-2"
                onClick={onReadAgain}
              >
                <Trans>Read again</Trans>
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}
      {mapinfoError && (
        <Alert variant="warning" className="p-2.5">
          <AlertCircle size={14} />
          <AlertDescription className="text-xs">
            <p className="break-words">
              <Trans>
                The map's settings could not be read, so the map info fields
                start empty.
              </Trans>{" "}
              {mapinfoError}
            </p>
          </AlertDescription>
        </Alert>
      )}
    </>
  );
}
