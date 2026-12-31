/**
 * The fields of a door that the mission uses, and the bar for the door that is selected on the map
 * (issue #7510). The Doors panel has the same fields in its rows.
 */

import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { Plus } from "lucide-react";
import { OptionSelect } from "@/components/OptionSelect";
import type { ExtensionTypes } from "../../extensions";
import { doorPlace, doorStateLabel } from "../../mapRooms";
import {
  DOOR_STARTS,
  type DoorStart,
  type Scenario,
  type ScenarioDoor,
} from "../../model";
import {
  addDoor,
  missionDoor,
  type NamedMapDoor,
  renameDoor,
  setDoorStart,
} from "./doors";
import type { ScenarioEdit } from "./edits";
import { NameField } from "./panels";

export function DoorName({
  scenario,
  door,
  extensions,
  onChange,
}: {
  scenario: Scenario;
  door: ScenarioDoor;
  extensions?: ExtensionTypes;
  onChange: (edit: ScenarioEdit) => void;
}) {
  const { t } = useLingui();
  const { id } = door;
  return (
    <NameField
      name={id}
      label={t`Name of ${id}`}
      className="h-7 w-40 text-xs"
      onRename={(wanted) => {
        const to = wanted.trim();
        if (!to) return t`A door needs a name`;
        if (scenario.doors?.some((one) => one.id === to))
          return t`A door called ${to} already exists`;
        onChange((doc) => renameDoor(doc, id, to, extensions));
        return null;
      }}
    />
  );
}

/** The state that a door starts in. A broken one stays as it is. */
export function DoorStartSelect({
  door,
  inMap,
  onChange,
}: {
  door: ScenarioDoor;
  /** Undefined for one that the map does not have. */
  inMap: NamedMapDoor | undefined;
  onChange: (edit: ScenarioEdit) => void;
}) {
  const { t } = useLingui();
  const { id } = door;
  const state = inMap && doorStateLabel(inMap.state);
  return (
    <OptionSelect
      size="sm"
      className="w-48 shrink-0 text-xs data-[size=sm]:h-7"
      ariaLabel={t`How ${id} starts`}
      value={door.starts ?? ""}
      onValueChange={(starts) =>
        onChange((doc) =>
          setDoorStart(doc, id, (starts || undefined) as DoorStart | undefined),
        )
      }
      options={[
        {
          value: "",
          label: state ? t`As on the map: ${state}` : t`As on the map`,
        },
        ...DOOR_STARTS.map((one) => ({
          value: one,
          label: doorStateLabel(one),
          disabled: inMap?.state === "broken",
        })),
      ]}
    />
  );
}

export function DoorBar({
  scenario,
  inMap,
  extensions,
  onChange,
}: {
  scenario: Scenario;
  inMap: NamedMapDoor;
  extensions?: ExtensionTypes;
  onChange: (edit: ScenarioEdit) => void;
}) {
  const door = missionDoor(scenario, inMap.id);
  return (
    <div className="flex w-fit flex-wrap items-center gap-1.5 rounded-md border border-border/60 bg-card/85 p-1 pl-2 backdrop-blur">
      {door ? (
        <DoorName {...{ scenario, door, extensions, onChange }} />
      ) : (
        <span className="text-xs">{inMap.label}</span>
      )}
      <span className="font-mono text-[11px] text-muted-foreground">
        {doorPlace(inMap)}
      </span>
      {door ? (
        <DoorStartSelect {...{ door, inMap, onChange }} />
      ) : (
        <>
          <span className="text-[11px] text-muted-foreground">
            {doorStateLabel(inMap.state)}
          </span>
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1.5 px-2 text-xs"
            onClick={() => onChange((doc) => addDoor(doc, inMap))}
          >
            <Plus className="size-3.5" /> <Trans>Use in the mission</Trans>
          </Button>
        </>
      )}
    </div>
  );
}
