import { Trans } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";

/**
 * What an import asks when a map with the same id is installed: replace it, or
 * keep the installed one. Import map asks it for a zip, and a campaign import
 * asks it for the map the campaign carries.
 */
export function ReplaceMapQuestion({
  title,
  from,
  onReplace,
  onKeep,
}: {
  /** The installed map's title. */
  title: string;
  /** Where the new map comes from. */
  from: "zip" | "campaign";
  onReplace: () => void;
  onKeep: () => void;
}) {
  // Named as it was in Import map, so the translations keep their key.
  const existingTitle = title;
  return (
    <>
      <p className="text-sm">
        {from === "zip" ? (
          <Trans>
            A map called "{existingTitle}" is already installed. Replace it with
            the one in this zip?
          </Trans>
        ) : (
          <Trans>
            A map called "{existingTitle}" is already installed, and the
            campaign carries a different version of it. Replace it with the one
            in the campaign?
          </Trans>
        )}
      </p>
      <p className="text-sm text-muted-foreground">
        <Trans>
          A conquest in progress on it is kept and carries on with the new map.
        </Trans>
      </p>
      <div className="flex gap-2">
        <Button onClick={onReplace}>
          <Trans>Replace the map</Trans>
        </Button>
        <Button variant="outline" onClick={onKeep}>
          <Trans>Keep the installed map</Trans>
        </Button>
      </div>
    </>
  );
}
