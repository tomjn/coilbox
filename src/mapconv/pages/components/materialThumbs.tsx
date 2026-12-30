/** The list of ground materials with their small pictures (issue #7358). */

import { ImageOff } from "lucide-react";
import { useEffect, useState } from "react";
import { mapconvThumbUrl } from "@/lib/assetUrl";
import { errorText } from "@/lib/helpers";
import { type MaterialKind, mcBuiltInMaterials } from "../../bindings";
import type { MapDoc, Material } from "../../mapDoc";
import {
  hasFormerPicture,
  isMaterialKind,
  listedMaterial,
  MATERIAL_KINDS,
  materialsOf,
  newMaterial,
} from "../../materialEdits";
import type { MaterialsState } from "../../useMaterials";

/** Every material there is: coilbox's own, and then those that the author added. */
export function allMaterials(doc: MapDoc): Material[] {
  const list = materialsOf(doc);
  return [
    ...MATERIAL_KINDS.map(
      (kind) => listedMaterial(doc, kind) ?? newMaterial(doc, kind, ""),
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

/** Draws the small picture of a material. `error` is why coilbox's own cannot be read. */
export function useMaterialThumbs(pictures: MaterialsState["pictures"]) {
  const builtIn = useBuiltInPictures();
  const sourceOf = (material: Material) => {
    const { id, picture } = material;
    const read = pictures.get(picture);
    if (typeof read === "string") return null;
    // The whole picture made this small is one flat colour. That of one from before is still
    // what the map shows.
    if (isMaterialKind(id) && !hasFormerPicture(material) && builtIn.pictures)
      return mapconvThumbUrl(builtIn.pictures[id]);
    return read?.image.src ?? null;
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
  return { thumb, error: builtIn.error };
}
