import { Navigate, useLocation, useParams } from "react-router";

/**
 * Fill a target template's `:param` tokens from the matched route params.
 *
 * Pure, so a redirect's destination is tested without a router. Params arrive
 * decoded, so each is encoded back into the path it is being written into.
 *
 * A token with no matching param becomes empty rather than staying literal, so
 * a mistyped template lands on a wrong path instead of one containing a colon.
 */
export function legacyTarget(
  template: string,
  params: Readonly<Record<string, string | undefined>>,
): string {
  return template.replace(/:([A-Za-z0-9_]+)/g, (_, key: string) =>
    encodeURIComponent(params[key] ?? ""),
  );
}

/**
 * A redirect target with the query string added to it. `add` is what the old
 * path stands for, such as `mode=conquest`. A key the incoming query also has
 * keeps the incoming value.
 *
 * With nothing to add, the incoming query is appended as it was written, so a
 * code with unusual escapes reaches the new page unchanged.
 */
export function legacyQuery(
  target: string,
  search: string,
  add?: Readonly<Record<string, string>>,
): string {
  if (!add) return `${target}${search}`;
  const query = new URLSearchParams(search);
  for (const [key, value] of Object.entries(add)) {
    if (!query.has(key)) query.set(key, value);
  }
  const joined = query.toString();
  return joined ? `${target}?${joined}` : target;
}

/**
 * Build a lazy-route component that redirects a retired path to its new home,
 * substituting every dynamic segment and preserving any query string (e.g. a map
 * detail's old `?map=` filter link).
 *
 * Two sets of paths use this. The `content/replays*` and `content/stats*` links
 * retired when #467 moved Replays to Singleplayer and Stats to Multiplayer, and
 * the `content/*` browser paths retired when Content became Library. Both are
 * kept so old bookmarks, and the provenance links already written into
 * `content.replayState`, still resolve.
 *
 * `add` puts parameters into the query, for a path that stands for a filter on
 * its new page. See {@link legacyQuery}.
 *
 * Takes a template rather than a builder function because the Library rename
 * added paths with two dynamic segments (`content/games/:name/units/:unit`) and
 * a segment not called `name` (`content/blueprints/:id`), neither of which the
 * single-`name` builder could express.
 */
export function makeLegacyRedirect(
  template: string,
  add?: Readonly<Record<string, string>>,
) {
  // biome-ignore lint/correctness/noComponentHookFactories: called once per route when the plugin is declared, never during a render
  return function LegacyRedirect() {
    const params = useParams();
    const { search } = useLocation();
    return (
      <Navigate
        to={legacyQuery(legacyTarget(template, params), search, add)}
        replace
      />
    );
  };
}
