import { useLingui } from "@lingui/react/macro";
import { Button } from "@picoframe/frame";
import { open } from "@tauri-apps/plugin-dialog";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Field } from "@/components/Field";
import { OptionSelect } from "@/components/OptionSelect";
import { errorText } from "@/lib/helpers";
import { getImageInfo } from "../../imageCache";
import { useImageVersion } from "../../imageFiles";
import { type MapDoc, type Mark, markPath } from "../../mapDoc";
import { useImageFilters } from "./AdvancedOptions";
import { namePicture, usePictures } from "./projectPictures";

const NONE = "none";
/** Keeps a picture called "none" apart from None. */
const optionOf = (name: string) => `picture:${name}`;

/** A mark's picture at the size of a line of text. Its name stands beside it. */
function MarkPicture({ path }: { path: string }) {
  const [src, setSrc] = useState<string>();
  const version = useImageVersion(path);
  // biome-ignore lint/correctness/useExhaustiveDependencies: version is the trigger to read again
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
  }, [path, version]);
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
 * has, a choice of the project's pictures, and a way to add one (issue #7242).
 */
export function MarkField({
  doc,
  folder,
  marks,
  none,
  change,
  onChoose,
  children,
}: {
  doc: MapDoc;
  /** The project's folder. */
  folder: string;
  marks: readonly Mark[];
  /** What the choice of no picture is called. */
  none?: string;
  change: (next: MapDoc) => void;
  /** Null is no picture. `from` is the document to change, which has the picture
   *  where it was added just now, so that both are one step for undo. */
  onChoose: (name: string | null, from: MapDoc) => void;
  /** Buttons that stand beside Add picture. */
  children?: ReactNode;
}) {
  const { t } = useLingui();
  const names = Object.keys(doc.markPictures ?? {});
  const pictures = usePictures();
  const filters = useImageFilters();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A picture is copied after a wait, so it is chosen for the page as it is by then.
  const latest = useRef({ folder, doc, change, onChoose });
  latest.current = { folder, doc, change, onChoose };
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  // An error from another project has no place here.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the folder is the trigger
  useEffect(() => setError(null), [folder]);

  async function add() {
    setError(null);
    setAdding(true);
    try {
      const source = await open({
        title: t`Select a picture`,
        multiple: false,
        filters,
      });
      if (typeof source !== "string") return;
      const { picture } = await pictures.add(source);
      const now = latest.current;
      // Another project was opened meanwhile.
      if (now.folder !== folder) return;
      const [from, name] = namePicture(now.doc, source, picture);
      // With the field gone, what it would choose for may be gone too.
      if (shown.current) now.onChoose(name, from);
      else if (from !== now.doc) now.change(from);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setAdding(false);
    }
  }

  const picture = (name: string) => {
    const path = markPath(doc, name);
    return path && <MarkPicture path={`${folder}/${path}`} />;
  };
  const several = marks.length > 1;
  const chosen = marks.length === 1 ? optionOf(marks[0].picture) : NONE;
  return (
    <div className="space-y-1.5">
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
            if (name !== undefined || value === NONE)
              onChoose(name ?? null, doc);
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
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="sm"
          variant="outline"
          disabled={adding || pictures.unavailable}
          onClick={add}
        >
          {t`Add picture`}
        </Button>
        {children}
      </div>
      {error && <p className="break-words text-xs text-destructive">{error}</p>}
      {marks.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {t`Painted into the map's texture. Shows in every game.`}
        </p>
      )}
    </div>
  );
}
