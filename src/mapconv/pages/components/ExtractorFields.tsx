import { useLingui } from "@lingui/react/macro";
import { OptionSelect } from "@/components/OptionSelect";
import { useUnitsyncGameHeaders } from "@/content/config";
import { GamePickerField } from "@/play/pages/components/GamePickerButton";

import { HelpTip } from "./Help";
import type { ExtractorChoice } from "./useExtractorChoice";

/** The Metal tool's choice of game and of extractor. */
export function ExtractorFields({ choice }: { choice: ExtractorChoice }) {
  const { t } = useLingui();
  const { headers } = useUnitsyncGameHeaders(
    choice.enginePath,
    choice.rootPath,
  );
  const { extractors, chosen, error } = choice;
  // Two of one name are told apart by what they extract.
  const label = ({ name, extractsMetal }: (typeof extractors)[number]) =>
    extractors.filter((e) => e.name === name).length > 1
      ? `${name} (${extractsMetal})`
      : name;

  return (
    <div className="space-y-1.5">
      <GamePickerField
        value={choice.gameName}
        onValueChange={choice.chooseGame}
        games={choice.games}
        headers={headers}
        placeholder={choice.scanning ? t`Reading games...` : t`No game`}
        ariaLabel={t`Game whose extractors to use`}
        disabled={choice.games.length === 0}
        gamesLoading={choice.scanning}
        scanError={choice.scanError}
      />
      {(chosen || choice.reading) && (
        <div className="flex items-center gap-1.5">
          <OptionSelect
            ariaLabel={t`Extractor`}
            size="sm"
            value={chosen?.id ?? ""}
            placeholder={t`Reading units...`}
            disabled={!chosen}
            onValueChange={choice.choose}
            options={extractors.map((e) => ({ value: e.id, label: label(e) }))}
          />
          <HelpTip>{t`Income is before any bonus from the game.`}</HelpTip>
        </div>
      )}
      {error && (
        <p className="break-words text-xs text-destructive">
          {t`Could not read the game's units: ${choice.error}`}
        </p>
      )}
    </div>
  );
}
