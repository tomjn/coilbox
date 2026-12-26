import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn, Input } from "@picoframe/frame";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderOpen, X } from "lucide-react";
import type { ReactNode } from "react";
import { Field } from "@/components/Field";
import { AssetPreview } from "./AssetPreview";

/**
 * A path field: a read-only text input showing the selected path plus a Browse
 * button that opens the native OS picker (`@tauri-apps/plugin-dialog`). We use
 * native pickers because a web view cannot enumerate the filesystem itself; the
 * surrounding option panels are hosted in side drawers instead of modal dialogs.
 *
 * Pass `directory` to pick a folder, or `filters` to constrain file types.
 */
export function PathField({
  label,
  hint,
  help,
  value,
  onChange,
  disabled,
  directory = false,
  filters,
  defaultPath,
  className,
  preview = false,
  previewPath,
  onInfo,
  placeholder,
}: {
  label: string;
  hint?: string;
  help?: ReactNode;
  value: string;
  onChange: (path: string) => void;
  disabled?: boolean;
  directory?: boolean;
  filters?: { name: string; extensions: string[] }[];
  defaultPath?: string;
  className?: string;
  /** Show a thumbnail + dimensions of the selected image. */
  preview?: boolean;
  /** The picture to preview in place of `value`, or null while there is none. */
  previewPath?: string | null;
  onInfo?: (info: { width: number; height: number }) => void;
  /** Shown while the field is empty. Defaults to "(none)". */
  placeholder?: string;
}) {
  const { t } = useLingui();
  async function browse() {
    const picked = await open({
      title: t`Select ${label}`,
      directory,
      multiple: false,
      filters: directory ? undefined : filters,
      defaultPath: defaultPath || value || undefined,
    });
    // `open` returns null on cancel, a string for a single selection.
    if (typeof picked === "string") onChange(picked);
  }

  return (
    <Field label={label} hint={hint} help={help} className={className}>
      <div className="flex gap-2">
        <Input
          // Or the names of the buttons beside it would be in its own.
          aria-label={label}
          value={value}
          readOnly
          placeholder={placeholder ?? t`(none)`}
          className="font-mono text-xs"
          disabled={disabled}
        />
        {value && !disabled && (
          <Button
            type="button"
            variant="outline"
            onClick={() => onChange("")}
            aria-label={t`Clear ${label}`}
            className={cn("shrink-0")}
          >
            <X />
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          onClick={browse}
          disabled={disabled}
          aria-label={t`Browse for ${label}`}
          className={cn("shrink-0")}
        >
          <FolderOpen /> <Trans>Browse</Trans>
        </Button>
      </div>
      {preview && value && previewPath !== null && (
        <AssetPreview path={previewPath ?? value} onInfo={onInfo} />
      )}
    </Field>
  );
}
