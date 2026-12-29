import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { ImageOff, ImagePlus, Loader2, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import { mapconvThumbUrl } from "@/lib/assetUrl";
import { errorText } from "@/lib/helpers";
import { type MaterialKind, mcBuiltInMaterials } from "../../bindings";
import type { Detail, MapDoc, Material } from "../../mapDoc";
import {
  builtInMaterial,
  coverOf,
  isMaterialKind,
  MATERIAL_KINDS,
  materialsOf,
  usedMaterials,
} from "../../materialEdits";
import { materialName } from "../../materialText";
import type { MaterialsState } from "../../useMaterials";
import { ListRow, PutDownButton } from "./ToolButtons";
import { ToolField } from "./ToolField";
import { ToolPart } from "./ToolPart";

/** Not the id of a material, which is a word or a UUID. */
const NONE = "-";

/** Every material there is: coilbox's own, and then those that the author added. */
function allMaterials(doc: MapDoc): Material[] {
  const list = materialsOf(doc);
  return [
    ...MATERIAL_KINDS.map(
      (kind) => list.find(({ id }) => id === kind) ?? builtInMaterial(kind, ""),
    ),
    ...list.filter(({ id }) => !isMaterialKind(id)),
  ];
}

/** The small pictures of coilbox's own materials, read while the section is open. */
function useBuiltInPictures() {
  const [read, setRead] = useState<{
    pictures?: Record<MaterialKind, string>;
    error?: string;
  }>({});
  useEffect(() => {
    let live = true;
    Promise.resolve()
      .then(() => mcBuiltInMaterials(undefined))
      .then(
        ({ pictures }) => live && setRead({ pictures }),
        (e: unknown) => live && setRead({ error: errorText(e) }),
      );
    return () => {
      live = false;
    };
  }, []);
  return read;
}

/**
 * The materials that the ground can be covered with (issue #7358): the one that covers all
 * of it, and the list, each with its picture. Opening one shows how it lies.
 */
export function MaterialsSection({
  doc,
  materials,
  disabled = false,
}: {
  doc: MapDoc;
  materials: MaterialsState;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  const builtIn = useBuiltInPictures();
  const [opened, setOpened] = useState<string | null>(null);
  /** What takes the place of the opened one, while that is asked. */
  const [instead, setInstead] = useState<string | null>(null);
  const { pictures, whyNot, busy } = materials;
  const off = disabled || busy || whyNot !== null;

  const all = allMaterials(doc);
  const one = all.find(({ id }) => id === opened);
  const others = all.filter(({ id }) => id !== opened);
  const isUsed = usedMaterials(doc).some(({ id }) => id === opened);
  const details: { value: Detail; label: string }[] = [
    { value: "rock", label: t({ message: "Rock", context: "ground texture" }) },
    { value: "pebbles", label: t`Pebbles` },
    { value: "ground", label: t`Ground` },
    { value: "shore", label: t`Shore` },
  ];

  const sourceOf = ({ id, picture }: Material) => {
    const read = pictures.get(picture);
    if (typeof read === "object") return read.image.src;
    // Not in the project yet, so it is as coilbox has it.
    if (picture === "" && isMaterialKind(id) && builtIn.pictures)
      return mapconvThumbUrl(builtIn.pictures[id]);
    return null;
  };
  const thumb = (material: Material) => {
    const src = sourceOf(material);
    return src ? (
      <img
        src={src}
        alt=""
        className="size-6 shrink-0 rounded-sm border border-border object-cover"
      />
    ) : (
      <span className="flex size-6 shrink-0 items-center justify-center rounded-sm border border-border text-muted-foreground">
        <ImageOff size={13} />
      </span>
    );
  };
  const option = (material: Material) => ({
    value: material.id,
    label: materialName(material),
    icon: thumb(material),
  });
  const pick = (id: string | null) => {
    setOpened(id);
    setInstead(null);
  };
  const remove = (by?: string) => {
    if (one) materials.remove(one.id, by);
    pick(null);
  };

  return (
    <div className="space-y-4">
      <Field label={t`Cover the whole map`}>
        <OptionSelect
          value={coverOf(doc)?.id ?? NONE}
          onValueChange={(id) => materials.cover(id === NONE ? null : id)}
          disabled={off}
          options={[{ value: NONE, label: t`None` }, ...all.map(option)]}
        />
      </Field>
      {whyNot && <p className="text-sm text-muted-foreground">{whyNot}</p>}
      {builtIn.error && (
        <p className="break-words text-sm text-destructive">{builtIn.error}</p>
      )}
      {materials.error && (
        <p role="alert" className="break-words text-sm text-destructive">
          {materials.error}
        </p>
      )}
      <ul aria-label={t`Materials`} className="space-y-0.5">
        {all.map((material) => {
          const why = pictures.get(material.picture);
          return (
            <li key={material.id}>
              <ListRow
                on={material.id === opened}
                className="h-8 gap-2 px-1"
                onClick={() =>
                  pick(material.id === opened ? null : material.id)
                }
              >
                {thumb(material)}
                <span className="truncate">{materialName(material)}</span>
              </ListRow>
              {typeof why === "string" && (
                <p className="break-words px-1 pb-1 text-xs text-destructive">
                  {why}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {one && (
        <ToolPart
          name={materialName(one)}
          end={
            <PutDownButton
              label={t`Clear selection`}
              onClick={() => pick(null)}
            />
          }
        >
          <div className="flex flex-wrap gap-1">
            <ToolField
              label={t`Tile size`}
              unit={t`elmos`}
              value={String(one.tileSize)}
              disabled={off}
              onCommit={(tileSize) => {
                if (tileSize > 0) materials.change(one.id, { tileSize });
              }}
            />
            <ToolField
              label={t`Angle`}
              unit="°"
              value={String(one.angle)}
              disabled={off}
              onCommit={(angle) => materials.change(one.id, { angle })}
            />
          </div>
          <Field label={t`Ground detail`}>
            <OptionSelect
              size="sm"
              value={one.detail}
              onValueChange={(detail) =>
                materials.change(one.id, { detail: detail as Detail })
              }
              disabled={off}
              options={details}
            />
          </Field>
          {!isMaterialKind(one.id) &&
            (instead === null ? (
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2"
                disabled={off}
                onClick={() => (isUsed ? setInstead(others[0].id) : remove())}
              >
                <Trash2 /> <Trans>Remove</Trans>
              </Button>
            ) : (
              <>
                <Field label={t`Put in its place`}>
                  <OptionSelect
                    size="sm"
                    value={instead}
                    onValueChange={setInstead}
                    disabled={off}
                    options={others.map(option)}
                  />
                </Field>
                <div className="flex gap-1.5">
                  <Button
                    size="sm"
                    className="h-7 px-2"
                    disabled={off}
                    onClick={() => remove(instead)}
                  >
                    <Trash2 /> <Trans>Remove</Trans>
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2"
                    onClick={() => setInstead(null)}
                  >
                    <Trans>Cancel</Trans>
                  </Button>
                </div>
              </>
            ))}
        </ToolPart>
      )}
      <Button
        size="sm"
        variant="outline"
        className="h-7 px-2"
        disabled={off}
        onClick={() => {
          void materials.add().then((id) => {
            if (id) pick(id);
          });
        }}
      >
        {busy ? <Loader2 className="animate-spin" /> : <ImagePlus />}
        <Trans>Add material</Trans>
      </Button>
    </div>
  );
}
