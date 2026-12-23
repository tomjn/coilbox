import { useLingui } from "@lingui/react/macro";
import { useEffect, useState } from "react";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import { getImageInfo } from "../../imageCache";
import { type MapDoc, type Mark, markPath } from "../../mapDoc";

const NONE = "none";
/** Keeps a picture called "none" apart from None. */
const optionOf = (name: string) => `picture:${name}`;

/** A mark's picture at the size of a line of text. Its name stands beside it. */
function MarkPicture({ path }: { path: string }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let live = true;
    setSrc(undefined);
    getImageInfo(path)
      .then((info) => {
        if (live) setSrc(info.thumb);
      })
      // Compile says why it cannot be read.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [path]);
  return (
    <span className="flex size-6 items-center justify-center">
      {src && (
        <img
          src={src}
          alt=""
          className="max-h-full max-w-full object-contain"
        />
      )}
    </span>
  );
}

/**
 * The picture on the ground at a metal spot or a vent (issue #6497): what it
 * has, and a choice of the project's pictures. Nothing is shown for a project
 * with no pictures.
 */
export function MarkField({
  doc,
  folder,
  marks,
  none,
  onChoose,
}: {
  doc: MapDoc;
  /** The project's folder. */
  folder: string;
  marks: readonly Mark[];
  /** What the choice of no picture is called. */
  none?: string;
  /** Null is no picture. */
  onChoose: (name: string | null) => void;
}) {
  const { t } = useLingui();
  const names = Object.keys(doc.markPictures ?? {});
  if (names.length === 0) return null;
  const picture = (name: string) => {
    const path = markPath(doc, name);
    return path && <MarkPicture path={`${folder}/${path}`} />;
  };
  const several = marks.length > 1;
  const chosen = marks.length === 1 ? optionOf(marks[0].picture) : NONE;
  return (
    <Field label={t`Mark on the ground`}>
      {several && (
        <ul className="mb-2 flex flex-wrap gap-x-3 gap-y-1 text-sm">
          {marks.map((mark, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: two marks can be the same picture, and the list is replaced as a whole on every change
            <li key={i} className="flex items-center gap-1">
              {picture(mark.picture)}
              {mark.picture}
            </li>
          ))}
        </ul>
      )}
      <OptionSelect
        ariaLabel={t`Mark on the ground`}
        size="sm"
        // A spot joined from several deposits has no one picture to show.
        value={several ? "" : chosen}
        placeholder={t`${marks.length} pictures`}
        onValueChange={(value) => {
          const name = names.find((n) => optionOf(n) === value);
          if (name !== undefined || value === NONE) onChoose(name ?? null);
        }}
        options={[
          { value: NONE, label: none ?? t`None` },
          ...names.map((name) => ({
            value: optionOf(name),
            label: name,
            icon: picture(name),
          })),
        ]}
      />
    </Field>
  );
}
