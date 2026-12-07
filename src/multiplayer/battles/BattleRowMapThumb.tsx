import { useLingui } from "@lingui/react/macro";
import { useState } from "react";
import { THUMB_MINIMAP_MIP, useUnitsyncMinimap } from "../../content/config";
import { MapDownloadThumb } from "../../content/pages/components/MapDownloadThumb";
import { MapThumb } from "../../content/pages/components/MapThumb";
import type { Battle } from "../bindings";

/**
 * A battle row's minimap box, and also its "download this map" control (issue
 * #2373). The minimap renders from the LOCAL unitsync copy, so a blank result
 * means "not installed here" (see `BattleRow`'s docstring). The download button
 * then shows the hub's striped picture of the map behind its icon. That same
 * box is where the download lives, rather than adding a fourth
 * control to a right-hand edge that already carries an invite link and a join
 * button.
 *
 * Rendered as its own element, outside the row's join button: once a map is
 * missing this box becomes a button in its own right, and a button cannot nest
 * inside another button (the row's join button wraps the title instead, see
 * `SuggestedMapCard` in `src/home/zones/SuggestedMap.tsx` for the same rule
 * applied to a card). Installed, it goes back to being the plain minimap
 * `BattleRow` always drew.
 */
export function BattleRowMapThumb({
  battle,
  enginePath,
  dataDir,
}: {
  battle: Battle;
  enginePath?: string;
  dataDir?: string;
}) {
  // Bumped after a download lands, to remount `Minimap` with a fresh
  // `useUnitsyncMinimap` call: that hook's effect only reruns on
  // enginePath/dataDir/mapName/mip, none of which change when a map appears on
  // disk. Remounting with a new `key` is the pattern `invalidateMapPreview`'s
  // own doc comment describes, and what `BattleRoomPage` does with its
  // `contentNonce` for the same reason.
  const [nonce, setNonce] = useState(0);

  return (
    <Minimap
      key={nonce}
      battle={battle}
      enginePath={enginePath}
      dataDir={dataDir}
      onDownloaded={() => setNonce((n) => n + 1)}
    />
  );
}

function Minimap({
  battle,
  enginePath,
  dataDir,
  onDownloaded,
}: {
  battle: Battle;
  enginePath?: string;
  dataDir?: string;
  onDownloaded: () => void;
}) {
  const { t } = useLingui();
  const battleMap = battle.map;
  const { url, loading } = useUnitsyncMinimap(
    enginePath,
    dataDir,
    battle.map,
    THUMB_MINIMAP_MIP,
  );
  // Not installed: unitsync answered (or can't be asked) and produced nothing.
  if (!loading && !url) {
    return (
      <MapDownloadThumb
        mapName={battle.map}
        enginePath={enginePath}
        dataDir={dataDir}
        className="w-14"
        onDownloaded={onDownloaded}
      />
    );
  }
  return (
    <div className="w-14 shrink-0 overflow-hidden rounded-md border border-border">
      <MapThumb
        url={url ?? undefined}
        loading={loading}
        alt={t`Minimap of ${battleMap}`}
      />
    </div>
  );
}
