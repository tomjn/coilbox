import { useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { open } from "@tauri-apps/plugin-dialog";
import { type ReactNode, useEffect, useState } from "react";
import { Field } from "@/components/Field";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { describeError } from "@/i18n/uiError";
import { conquestMapUrl } from "@/lib/assetUrl";
import { imageSize } from "../handmade/decode";
import type { ResolvedManifest } from "../handmade/manifest";
import type { MapEditing } from "./useMapEditing";

/** The types `conquest_map_file_import` takes for each role. */
export const PICTURE_EXTENSIONS = ["png", "jpg", "jpeg"];
export const HEIGHTMAP_EXTENSIONS = ["png", "jpg", "jpeg", "webp"];

/** Whether a picture `pixels` in size has the shape of a map `size` in units. */
export function fitsMapShape(
  pixels: { width: number; height: number },
  size: { width: number; height: number },
): boolean {
  return (
    Math.round((pixels.width * size.height) / size.width) === pixels.height
  );
}

/**
 * A number field that changes the map when it loses focus. Blank leaves the
 * key out, so the map takes its default.
 */
function NumberSetting({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: number | undefined;
  /** Answers whether the map took the value. */
  onCommit: (value: number | undefined) => boolean;
}) {
  const shown = value === undefined ? "" : String(value);
  const [draft, setDraft] = useState(shown);
  // An undo puts another value in the map.
  useEffect(() => setDraft(shown), [shown]);
  return (
    <Field label={label}>
      <Input
        type="number"
        min={0}
        step="any"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          const text = draft.trim();
          if (text === shown) return;
          // A value the map refuses gives way to the one it has.
          if (!onCommit(text === "" ? undefined : Number(text))) {
            setDraft(shown);
          }
        }}
      />
    </Field>
  );
}

/** A row naming a file the map uses, with the buttons that change it. */
function FileSetting({
  label,
  file,
  children,
}: {
  label: string;
  file: string | undefined;
  children: ReactNode;
}) {
  const { t } = useLingui();
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium leading-none">
        {label}
      </legend>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
          {file ?? t`None`}
        </span>
        {children}
      </div>
    </fieldset>
  );
}

/** A key left out of the map when `value` is undefined. */
function withKey<T extends object, K extends keyof T>(
  object: T,
  key: K,
  value: T[K] | undefined,
): T {
  const { [key]: _old, ...rest } = object;
  return (value === undefined ? rest : { ...rest, [key]: value }) as T;
}

/** The map's own settings, in the editor's side panel. */
export function MapSettings({
  id,
  editing,
}: {
  id: string;
  editing: MapEditing;
}) {
  const { t } = useLingui();
  const { manifest } = editing;
  const [fileError, setFileError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const land = manifest.kind === "land";

  const pick = async (
    title: string,
    extensions: string[],
  ): Promise<string | undefined> => {
    const path = await open({
      title,
      multiple: false,
      filters: [{ name: title, extensions }],
    });
    return typeof path === "string" ? path : undefined;
  };

  const run = async (work: () => Promise<void>) => {
    setFileError(null);
    setBusy(true);
    try {
      await work();
    } catch (e) {
      setFileError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const replacePicture = () =>
    run(async () => {
      const path = await pick(t`Picture`, PICTURE_EXTENSIONS);
      if (!path) return;
      const file = await editing.importFile("picture", path);
      const pixels = await imageSize(conquestMapUrl(id, file));
      const { size } = manifest;
      if (!fitsMapShape(pixels, size)) {
        const { width, height } = pixels;
        const wanted = Math.round((width * size.height) / size.width);
        setFileError(
          t`That picture is ${width} by ${height} pixels. A picture ${width} pixels wide must be ${wanted} pixels high to have this map's shape.`,
        );
        return;
      }
      editing.change((m) => ({
        ...m,
        files: { ...m.files, picture: file },
      }));
    });

  const setHeightmap = () =>
    run(async () => {
      const path = await pick(t`Height image`, HEIGHTMAP_EXTENSIONS);
      if (!path) return;
      const file = await editing.importFile("heightmap", path);
      editing.change((m) => ({
        ...m,
        files: { ...m.files, heightmap: file },
      }));
    });

  const removeHeightmap = () =>
    editing.change((m) => ({
      ...m,
      files: withKey(m.files, "heightmap", undefined),
    }));

  const typeInto = (
    key: "title" | "description",
    value: string,
  ): ((m: ResolvedManifest) => ResolvedManifest) =>
    key === "title"
      ? (m) => ({ ...m, title: value })
      : (m) => withKey(m, "description", value === "" ? undefined : value);

  return (
    <section className="flex flex-col gap-4" aria-labelledby="map-settings">
      <h2 id="map-settings" className="text-sm font-semibold">
        {t`Map settings`}
      </h2>
      <Field label={t`Title`}>
        <Input
          value={manifest.title}
          onChange={(e) => editing.type(typeInto("title", e.target.value))}
          onBlur={editing.commitTyping}
        />
      </Field>
      <Field label={t`Description`}>
        <Textarea
          value={manifest.description ?? ""}
          onChange={(e) =>
            editing.type(typeInto("description", e.target.value))
          }
          onBlur={editing.commitTyping}
        />
      </Field>
      {land && (
        <>
          <FileSetting label={t`Picture`} file={manifest.files.picture}>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void replacePicture()}
            >
              {t`Replace`}
            </Button>
          </FileSetting>
          <FileSetting label={t`Height image`} file={manifest.files.heightmap}>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void setHeightmap()}
            >
              {manifest.files.heightmap === undefined ? t`Add` : t`Replace`}
            </Button>
            {manifest.files.heightmap !== undefined && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={removeHeightmap}
              >
                {t`Remove`}
              </Button>
            )}
          </FileSetting>
          {fileError && (
            <p role="alert" className="text-sm text-destructive">
              {fileError}
            </p>
          )}
          <NumberSetting
            label={t`Height scale`}
            value={manifest.heightScale}
            onCommit={(value) =>
              editing.change((m) => withKey(m, "heightScale", value))
            }
          />
          {manifest.regions?.mode === "auto" && (
            <NumberSetting
              label={t`Region reach`}
              value={manifest.regions.reach}
              onCommit={(value) =>
                editing.change((m) =>
                  m.regions
                    ? { ...m, regions: withKey(m.regions, "reach", value) }
                    : m,
                )
              }
            />
          )}
          {manifest.regions === undefined && (
            <BackgroundSetting
              value={manifest.background}
              onCommit={(value) =>
                editing.change((m) => withKey(m, "background", value))
              }
            />
          )}
          <Field
            label={t`Towns`}
            className="flex-row items-center justify-between"
          >
            <Switch
              checked={manifest.towns === true}
              onCheckedChange={(on) =>
                editing.change((m) =>
                  withKey(m, "towns", on ? true : undefined),
                )
              }
            />
          </Field>
        </>
      )}
    </section>
  );
}

/** The colour a hand-painted map's regions image uses for no region. */
function BackgroundSetting({
  value,
  onCommit,
}: {
  value: string | undefined;
  /** Answers whether the map took the value. */
  onCommit: (value: string | undefined) => boolean;
}) {
  const { t } = useLingui();
  const shown = value ?? "";
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);
  return (
    <Field label={t`Background colour`}>
      <Input
        value={draft}
        placeholder="#rrggbb"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          const text = draft.trim();
          if (text === shown) return;
          if (!onCommit(text === "" ? undefined : text)) setDraft(shown);
        }}
      />
    </Field>
  );
}
