import { useLingui } from "@lingui/react/macro";
import { ColourField } from "@/mapconv/pages/components/MapinfoOptions";
import { accentFromHex, accentHex } from "../../accent";

/** What the swatch holds, dimmed, while there is no colour to show. */
const NO_ACCENT_SWATCH = "#808080";

/** The campaign's accent colour. A stored value that cannot be read is left
 *  in the document until the author picks over it or resets it. */
export function CampaignAccentField({
  accent,
  onChange,
  label,
}: {
  accent: string | undefined;
  onChange: (accent: string | undefined) => void;
  /** What the field is called. The campaign's own accent by default. */
  label?: string;
}) {
  const { t } = useLingui();
  const hex = accentHex(accent);
  return (
    // Capped, or the swatch fills the column and dwarfs the fields beside it.
    <div className="max-w-xs">
      <ColourField
        label={label ?? t`Accent colour`}
        value={hex ?? ""}
        fallback={NO_ACCENT_SWATCH}
        canReset={accent !== undefined}
        hint={
          accent === undefined
            ? t`Not set`
            : hex === null
              ? t`Not a colour: ${accent}`
              : undefined
        }
        onChange={(picked) =>
          onChange(picked === "" ? undefined : accentFromHex(picked))
        }
      />
    </div>
  );
}
