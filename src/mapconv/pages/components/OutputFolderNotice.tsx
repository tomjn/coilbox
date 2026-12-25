import { Trans } from "@lingui/react/macro";
import { AlertTriangle } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { formatList } from "@/lib/format";

/** What to know of the output folder before a compile. It stops nothing. */
export function OutputFolderNotice({
  gone,
  replaces,
  shared,
}: {
  /** The folder is not there. */
  gone: boolean;
  /** The project that a compile would put this page in place of. */
  replaces: string | null;
  /** The other projects that have the folder. */
  shared: string[];
}) {
  const names = formatList(shared, "conjunction");
  if (!gone && replaces === null && shared.length === 0) return null;
  return (
    <Alert variant="warning" className="p-2.5">
      <AlertTriangle size={14} />
      <AlertDescription className="space-y-1 text-xs">
        {gone && (
          <p>
            <Trans>
              This folder is not there. It may have been deleted, or be on a
              drive that is not connected.
            </Trans>
          </p>
        )}
        {replaces !== null && (
          <p>
            <Trans>
              This is the folder of the map project {replaces}. Compile puts the
              settings on this page in place of the ones kept for it. What you
              place on the map is saved in that project at once.
            </Trans>
          </p>
        )}
        {shared.length > 0 && (
          <p>
            <Trans>
              This is also the folder of {names}. There is one mapinfo.lua and
              one set of start boxes, metal layout and features Lua in it, so
              the map written last replaces them. A map with the same output
              name is replaced too.
            </Trans>
          </p>
        )}
      </AlertDescription>
    </Alert>
  );
}
