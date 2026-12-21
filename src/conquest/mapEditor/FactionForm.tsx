import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { type FormEvent, useState } from "react";
import { CheckField, Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import { aiKey } from "../../play/participants";
import type { ResolvedManifest } from "../handmade/manifest";
import {
  addFaction,
  canUnpickFaction,
  capitalOf,
  type FactionDraft,
  isPlayable,
  nextFactionColor,
  placesOf,
  updateFaction,
} from "./playRules";
import type { MapEditing } from "./useMapEditing";
import { useMapGame } from "./useMapGame";

/** The select value for an AI or side the faction leaves to the game. An empty
 * value is not allowed for a select item. */
const GAME_DECIDES = "game-decides";

/** The options of a select that has a first choice meaning no value. The value
 * the manifest already holds is listed even when the game does not offer it,
 * so the select shows it. */
function withHeld(
  first: { value: string; label: string },
  offered: { value: string; label: string }[],
  held: string | undefined,
) {
  const missing =
    held !== undefined && !offered.some((o) => o.value === held)
      ? [{ value: held, label: held }]
      : [];
  return [first, ...offered, ...missing];
}

/** The aggression field's text as a number from 0 to 1, undefined when blank,
 * or null when it is neither. */
function readAggression(text: string): number | undefined | null {
  const trimmed = text.trim();
  if (trimmed === "") return undefined;
  const n = Number(trimmed);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : null;
}

/**
 * The form for one faction, shown in the frame's drawer. With `factionId` it
 * edits that faction, and without one it adds a faction. `manifest` is the map
 * as the drawer was opened. The change itself is made on the newest map, so a
 * change made since then is not lost.
 */
export function FactionForm({
  manifest,
  factionId,
  editing,
  onDone,
}: {
  manifest: ResolvedManifest;
  factionId?: string;
  editing: MapEditing;
  onDone: () => void;
}) {
  const { t } = useLingui();
  const faction = manifest.factions.find((f) => f.id === factionId);
  const ownCapital = faction ? capitalOf(manifest, faction.id)?.id : undefined;
  const game = useMapGame(manifest);

  const [name, setName] = useState(faction?.name ?? "");
  const [color, setColor] = useState(
    faction?.color ?? nextFactionColor(manifest),
  );
  const [capital, setCapital] = useState(ownCapital ?? "");
  const [playable, setPlayable] = useState(
    faction ? isPlayable(faction) : true,
  );
  const [aggression, setAggression] = useState(
    faction?.aggression === undefined ? "" : String(faction.aggression),
  );
  const [ai, setAi] = useState(faction?.aiKey ?? GAME_DECIDES);
  const [side, setSide] = useState(faction?.side ?? GAME_DECIDES);

  const places = placesOf(manifest).filter(
    (p) => !p.capital || p.id === ownCapital,
  );
  const aggressionValue = readAggression(aggression);
  const canSave =
    name.trim() !== "" && capital !== "" && aggressionValue !== null;
  // The last faction the player can pick stays pickable.
  const canUntick = faction ? canUnpickFaction(manifest, faction.id) : true;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSave) return;
    const draft: FactionDraft = {
      name: name.trim(),
      color,
      capital,
      playable,
      aggression: aggressionValue ?? undefined,
      aiKey: ai === GAME_DECIDES ? undefined : ai,
      side: side === GAME_DECIDES ? undefined : side,
    };
    const kept = editing.change((m) =>
      faction
        ? updateFaction(m, faction.id, draft)
        : addFaction(m, draft).manifest,
    );
    if (kept) onDone();
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      <Field label={t`Name`}>
        <Input value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label={t`Colour`}>
        <input
          type="color"
          value={color}
          onChange={(e) => setColor(e.target.value)}
          className="color-swatch h-8 w-12 cursor-pointer rounded border border-white/25 bg-transparent p-0"
        />
      </Field>
      <Field label={t`Capital`}>
        <OptionSelect
          ariaLabel={t`Capital`}
          value={capital}
          placeholder={t`Choose a location`}
          options={places.map((p) => ({ value: p.id, label: p.name }))}
          onValueChange={setCapital}
        />
      </Field>
      <CheckField
        label={t`The player can pick this faction`}
        checked={playable}
        disabled={playable && !canUntick}
        onChange={setPlayable}
      />
      <Field label={t`Aggression`}>
        <Input
          type="number"
          min={0}
          max={1}
          step="any"
          value={aggression}
          aria-invalid={aggressionValue === null}
          onChange={(e) => setAggression(e.target.value)}
        />
      </Field>
      <Field label={t`AI`}>
        <OptionSelect
          ariaLabel={t`AI`}
          value={ai}
          disabled={!game.installed}
          options={withHeld(
            { value: GAME_DECIDES, label: t`Chosen by difficulty` },
            game.ais.map((a) => ({
              value: aiKey(a),
              label: a.name ?? a.shortName,
            })),
            faction?.aiKey,
          )}
          onValueChange={setAi}
        />
      </Field>
      <Field label={t`Side`}>
        <OptionSelect
          ariaLabel={t`Side`}
          value={side}
          disabled={!game.installed}
          options={withHeld(
            { value: GAME_DECIDES, label: t`Engine default` },
            game.sides.map((s) => ({ value: s.name, label: s.name })),
            faction?.side,
          )}
          onValueChange={setSide}
        />
      </Field>
      <Button type="submit" disabled={!canSave} className="self-start">
        <Trans>Save</Trans>
      </Button>
    </form>
  );
}
