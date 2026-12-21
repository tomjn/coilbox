import { Trans, useLingui } from "@lingui/react/macro";
import { Button, useDrawer } from "@picoframe/frame";
import { ChevronRight, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { ConfirmPopover } from "@/components/ConfirmPopover";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { nextDrawerKey } from "@/general/drawerKey";
import type { ResolvedManifest } from "../handmade/manifest";
import { FactionForm } from "./FactionForm";
import {
  canRemoveFaction,
  placesOf,
  playableFactions,
  removeFaction,
  setPlayerFaction,
  setWarpath,
} from "./playRules";
import type { MapEditing } from "./useMapEditing";

/** The select value for a choice that leaves its key out of the map. An empty
 * value is not allowed for a select item. */
const NONE = "none";

type Ends = { start?: string; goal?: string };

/**
 * The Warpath start and goal. The map keeps both or neither, so an end chosen
 * on its own is held here until the other is chosen.
 */
function WarpathEnds({
  manifest,
  editing,
}: {
  manifest: ResolvedManifest;
  editing: MapEditing;
}) {
  const { t } = useLingui();
  const saved = manifest.warpath;
  const [held, setHeld] = useState<Ends>(saved ?? {});
  // An undo or a redo puts another pair in the map. A half chosen end stays,
  // but a pair the map no longer has goes.
  const savedKey = saved ? `${saved.start}\n${saved.goal}` : "";
  const [seen, setSeen] = useState(savedKey);
  if (seen !== savedKey) {
    setSeen(savedKey);
    if (saved) setHeld(saved);
    else if (held.start !== undefined && held.goal !== undefined) setHeld({});
  }

  const places = placesOf(manifest);
  const choose = (end: keyof Ends, value: string) => {
    const next: Ends = { ...held, [end]: value === NONE ? undefined : value };
    setHeld(next);
    const both = next.start !== undefined && next.goal !== undefined;
    const wantStart = both ? next.start : undefined;
    const wantGoal = both ? next.goal : undefined;
    if (wantStart === saved?.start && wantGoal === saved?.goal) return;
    editing.change((m) => setWarpath(m, wantStart, wantGoal));
  };
  const select = (end: keyof Ends, label: string, other: keyof Ends) => (
    <Field label={label}>
      <OptionSelect
        ariaLabel={label}
        value={held[end] ?? NONE}
        options={[
          { value: NONE, label: t`None` },
          ...places
            .filter((p) => p.id !== held[other])
            .map((p) => ({ value: p.id, label: p.name })),
        ]}
        onValueChange={(value) => choose(end, value)}
      />
    </Field>
  );
  return (
    <>
      {select("start", t`Warpath start`, "goal")}
      {select("goal", t`Warpath goal`, "start")}
    </>
  );
}

/**
 * The factions, who the player starts as and the Warpath start and goal, in a
 * section of the editor's side panel that is closed until opened. A campaign map
 * has no use for any of it. A faction is added and edited in the frame's drawer.
 */
export function PlaySetup({
  manifest,
  editing,
  open,
  onOpenChange,
}: {
  manifest: ResolvedManifest;
  editing: MapEditing;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useLingui();
  const drawer = useDrawer();
  const pickable = playableFactions(manifest);

  const openForm = (factionId?: string) =>
    drawer.open({
      title: factionId ? t`Edit faction` : t`Add faction`,
      width: "28rem",
      content: (
        <FactionForm
          key={nextDrawerKey()}
          manifest={manifest}
          factionId={factionId}
          editing={editing}
          onDone={drawer.close}
        />
      ),
    });

  return (
    <Collapsible
      open={open}
      onOpenChange={onOpenChange}
      className="flex flex-col gap-2"
    >
      <h2 className="text-sm font-semibold">
        <CollapsibleTrigger className="group flex w-full items-center gap-2 rounded-md py-1 text-left hover:text-foreground/80">
          <ChevronRight className="size-4 shrink-0 transition-transform group-data-[state=open]:rotate-90" />
          <Trans>Play setup</Trans>
        </CollapsibleTrigger>
      </h2>
      <CollapsibleContent className="flex flex-col gap-4">
        <ul className="flex flex-col gap-1.5" aria-label={t`Factions`}>
          {manifest.factions.map((faction) => {
            const name = faction.name;
            return (
              <li key={faction.id} className="flex items-center gap-2">
                <span
                  aria-hidden
                  className="size-4 shrink-0 rounded-sm border border-white/25"
                  style={{ backgroundColor: faction.color }}
                />
                <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label={t`Edit ${name}`}
                  onClick={() => openForm(faction.id)}
                >
                  <Pencil className="size-4" aria-hidden />
                </Button>
                <ConfirmPopover
                  triggerProps={{
                    variant: "ghost",
                    size: "icon",
                    "aria-label": t`Remove ${name}`,
                    disabled: !canRemoveFaction(manifest, faction.id),
                  }}
                  heading={t`Remove ${name}?`}
                  description={t`Every location ${name} owns becomes neutral and stops being a capital.`}
                  confirmLabel={t`Remove faction`}
                  busyLabel={t`Removing…`}
                  onConfirm={() => {
                    editing.change((m) => removeFaction(m, faction.id));
                  }}
                >
                  <Trash2 className="size-4" aria-hidden />
                </ConfirmPopover>
              </li>
            );
          })}
        </ul>
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={() => openForm()}
        >
          <Trans>Add faction</Trans>
        </Button>
        <Field label={t`Default faction`}>
          <OptionSelect
            ariaLabel={t`Default faction`}
            value={manifest.playerFaction ?? NONE}
            options={[
              { value: NONE, label: t`First in the list` },
              ...pickable.map((f) => ({ value: f.id, label: f.name })),
            ]}
            onValueChange={(value) =>
              editing.change((m) =>
                setPlayerFaction(m, value === NONE ? undefined : value),
              )
            }
          />
        </Field>
        <WarpathEnds manifest={manifest} editing={editing} />
      </CollapsibleContent>
    </Collapsible>
  );
}
