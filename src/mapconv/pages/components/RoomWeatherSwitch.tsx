import { useLingui } from "@lingui/react/macro";
import { CheckField } from "@/components/Field";
import type { MapDoc } from "../../mapDoc";
import { withRoomLook } from "../../roomEdits";
import { hasLaidRooms } from "../../roomGround";

/** Whether the weather of the game comes into the rooms. It is there while the map has any. */
export function RoomWeatherSwitch({
  doc,
  onChange,
  disabled,
}: {
  doc: MapDoc;
  onChange: (doc: MapDoc) => void;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  if (!hasLaidRooms(doc.rooms)) return null;
  return (
    <CheckField
      label={t`Weather in the rooms`}
      checked={!!doc.rooms?.weather}
      onChange={(on) =>
        onChange(withRoomLook(doc, { weather: on || undefined }))
      }
      disabled={disabled}
    />
  );
}
