import type { HandmadeMapError } from "../../handmade/errors";

/**
 * What the reader found wrong with a map folder, in the author's terms. With
 * `onSelect`, a problem that names one of `locations` is a button that picks
 * that location, as the map editor's problems list needs.
 */
export function MapErrorList({
  errors,
  locations,
  onSelect,
}: {
  errors: HandmadeMapError[];
  /** The ids of the locations a problem can pick. */
  locations?: ReadonlySet<string>;
  onSelect?: (id: string) => void;
}) {
  return (
    <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground">
      {errors.map((e) => {
        const id = "id" in e && typeof e.id === "string" ? e.id : undefined;
        return (
          <li key={e.message}>
            {onSelect && id !== undefined && locations?.has(id) ? (
              <button
                type="button"
                className="align-top text-left underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                onClick={() => onSelect(id)}
              >
                {e.message}
              </button>
            ) : (
              e.message
            )}
          </li>
        );
      })}
    </ul>
  );
}
