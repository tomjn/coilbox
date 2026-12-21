import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, useDrawer } from "@picoframe/frame";
import { AlertCircle, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { ARCHIVE_MAPS_DIR } from "../../../conquest/handmade/archive";
import type {
  HandmadeMapList,
  HandmadeMapSummary,
} from "../../../conquest/handmade/library";
import { MapErrorList } from "../../../conquest/pages/components/MapErrorList";

/** How an unreadable map folder is named above the reasons it was refused. */
function unreadableMapTitle(u: {
  source: string;
  folder: string;
  carriedBy?: string;
}): string {
  const folder = u.folder;
  if (u.source === "game") {
    const mapsDir = ARCHIVE_MAPS_DIR;
    const game = u.carriedBy ?? "";
    return t`"${mapsDir}/${folder}" in ${game}`;
  }
  return u.source === "bundled"
    ? t`Bundled map folder "${folder}"`
    : t`Map folder "${folder}"`;
}

/** What the drawer lists: folders that could not be read, and ids used twice. */
function MapsNotListedList({
  unreadable,
  shadowed,
}: {
  unreadable: HandmadeMapList["unreadable"];
  shadowed: readonly HandmadeMapSummary[];
}) {
  return (
    <ul className="flex flex-col gap-2 p-4">
      {unreadable.map((u) => (
        <li key={`${u.source}/${u.carriedBy ?? ""}/${u.folder}`}>
          <Card className="gap-2 rounded-lg border-border/50 p-3 shadow-none">
            <span className="text-sm font-medium">{unreadableMapTitle(u)}</span>
            <MapErrorList errors={u.errors} />
          </Card>
        </li>
      ))}
      {shadowed.map((m) => {
        const mapId = m.id;
        return (
          <li key={m.id}>
            <Card className="gap-2 rounded-lg border-border/50 p-3 shadow-none">
              <span className="text-sm font-medium">{m.title}</span>
              <p className="text-sm text-muted-foreground">
                <Trans>
                  This map has the id "{mapId}", which a map in the list above
                  already uses, so the map is not listed. Change the id in its
                  map.json and import it again.
                </Trans>
              </p>
            </Card>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * A notice that some maps could not be listed, which opens the list in a
 * drawer. Nothing when every map was listed.
 */
export function MapsNotListedNotice({
  unreadable,
  shadowed,
}: {
  unreadable: HandmadeMapList["unreadable"];
  shadowed: readonly HandmadeMapSummary[];
}) {
  const drawer = useDrawer();
  const count = unreadable.length + shadowed.length;
  if (count === 0) return null;
  return (
    <Alert>
      <AlertCircle />
      <AlertDescription className="flex flex-wrap items-center gap-3">
        <Trans>Some maps could not be listed.</Trans>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            drawer.open({
              title: t`Maps that could not be listed`,
              width: "30rem",
              content: (
                <MapsNotListedList
                  unreadable={unreadable}
                  shadowed={shadowed}
                />
              ),
            })
          }
        >
          <Trans>Show the list</Trans>
        </Button>
      </AlertDescription>
    </Alert>
  );
}

/**
 * Said while the installed games are searched for maps they carry, which takes
 * one unitsync run a game. The rest of the list is already up (issue #3616).
 */
export function SearchingGames() {
  return (
    <p
      role="status"
      className="flex items-center gap-2 text-sm text-muted-foreground"
    >
      <Loader2 className="size-4 animate-spin" aria-hidden />
      <Trans>Searching your installed games for maps they carry.</Trans>
    </p>
  );
}
