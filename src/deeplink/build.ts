/**
 * Pure builder for `coilbox://` deep links (issue #498) - the exact inverse of
 * `parse.ts`. Turns a typed `DeepLinkAction` into the URL string that
 * `parseDeepLink` accepts, so every link this app generates is guaranteed to
 * round-trip through the same grammar the inbound handler enforces (issue
 * #388). No side effects and no app state: callers own the clipboard write and
 * any confirmation UI.
 *
 * Kept next to `parse.ts` deliberately, so the two are read and changed
 * together whenever the grammar moves.
 */

import { t } from "@lingui/core/macro";
import {
  normaliseHostPort,
  normaliseServerAddress,
} from "../lobby-servers/address";
import {
  battleIdFrom,
  DEEP_LINK_SCHEME,
  type DeepLinkAction,
  MAX_FIELD_LENGTH,
  MAX_LINK_CODE_LENGTH,
  MAX_LINK_LENGTH,
  MAX_URL_LENGTH,
  OPEN_SCREENS,
  validLinkBattlePassword,
  validOpenId,
} from "./parse";

export type BuildDeepLinkResult =
  | { ok: true; url: string }
  | { ok: false; reason: string };

const invalid = (reason: string): BuildDeepLinkResult => ({
  ok: false,
  reason,
});

/** A field is only worth putting in a link if it round-trips through
 * `parse.ts`'s own field reader: non-empty, trimmed, and within its size cap. */
function validField(value: string): boolean {
  const trimmed = value.trim();
  return trimmed !== "" && trimmed.length <= MAX_FIELD_LENGTH;
}

/**
 * Build a `coilbox://` URL for a validated deep-link action. Never throws:
 * an action that can't be expressed as a link that would parse back to itself
 * (a missing server/battle, an id-less id-needing screen, an oversized field)
 * resolves to `{ ok: false }` with a human-readable reason, so a caller can
 * hide the share affordance rather than hand out a broken link.
 */
export function buildDeepLink(
  // The hub writes the link that names a match, so nothing here builds one.
  action: Exclude<DeepLinkAction, { kind: "replayGame" }>,
): BuildDeepLinkResult {
  switch (action.kind) {
    case "join":
      return buildJoin(action);
    case "room":
      return buildRoom(action);
    case "import":
      return buildImport(action);
    case "open":
      return buildOpen(action);
  }
}

function buildRoom(
  action: Extract<DeepLinkAction, { kind: "room" }>,
): BuildDeepLinkResult {
  // The same checks the parser makes, so a link that would be refused on
  // arrival is never handed out (issue #3409). The address is written in the
  // form the dialog will show.
  if (
    !Number.isInteger(action.port) ||
    action.port < 1 ||
    action.port > 65535
  ) {
    return invalid(t`This room has no port to join on.`);
  }
  const address = normaliseHostPort(action.address.trim(), action.port);
  if (!address) return invalid(t`This room has no address to join at.`);
  const params = new URLSearchParams({
    address: address.host,
    port: String(address.port),
  });
  return { ok: true, url: `${DEEP_LINK_SCHEME}://room?${params.toString()}` };
}

function buildJoin(
  action: Extract<DeepLinkAction, { kind: "join" }>,
): BuildDeepLinkResult {
  // The same checks the parser makes, so a link that would be refused on
  // arrival is never handed out.
  const address = normaliseServerAddress(action.server);
  if (!address) return invalid(t`This battle has no server to join.`);
  const battle = battleIdFrom(action.battle);
  if (!battle) return invalid(t`This battle has no id to join.`);
  if (
    action.password !== undefined &&
    !validLinkBattlePassword(action.password)
  ) {
    return invalid(t`This battle's password cannot go in a link.`);
  }
  const params = new URLSearchParams({ server: address.address, battle });
  if (action.password) params.set("password", action.password);
  return { ok: true, url: `${DEEP_LINK_SCHEME}://join?${params.toString()}` };
}

function buildImport(
  action: Extract<DeepLinkAction, { kind: "import" }>,
): BuildDeepLinkResult {
  const { source } = action;
  if (source.type === "code") {
    const trimmed = source.code.trim();
    if (trimmed === "") return invalid(t`There is nothing to share yet.`);
    if (trimmed.length > MAX_LINK_CODE_LENGTH) {
      return invalid(t`This is too large to share as a link.`);
    }
    const params = new URLSearchParams({ code: trimmed });
    const url = `${DEEP_LINK_SCHEME}://import?${params.toString()}`;
    // Percent-encoding makes a code with spaces or quotes longer in a link.
    if (url.length > MAX_LINK_LENGTH) {
      return invalid(t`This is too large to share as a link.`);
    }
    return { ok: true, url };
  }

  const trimmedUrl = source.url.trim();
  if (trimmedUrl === "") return invalid(t`There is no URL to share.`);
  if (trimmedUrl.length > MAX_URL_LENGTH) {
    return invalid(t`This URL is too long for a link.`);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmedUrl);
  } catch {
    return invalid(t`That URL is invalid.`);
  }
  if (parsed.protocol !== "https:") {
    return invalid(t`Import URLs must be https.`);
  }
  const params = new URLSearchParams({ url: parsed.toString() });
  return { ok: true, url: `${DEEP_LINK_SCHEME}://import?${params.toString()}` };
}

function buildOpen(
  action: Extract<DeepLinkAction, { kind: "open" }>,
): BuildDeepLinkResult {
  const spec = OPEN_SCREENS[action.screen];
  if (spec.needsId && !action.id) {
    const screenName = action.screen;
    return invalid(t`Opening "${screenName}" needs an id.`);
  }
  if (action.id !== undefined && !validField(action.id)) {
    return invalid(t`This id is invalid for a link.`);
  }
  if (action.id !== undefined && !validOpenId(action.id.trim())) {
    return invalid(t`This id is invalid for a link.`);
  }
  const params = new URLSearchParams({ screen: action.screen });
  if (spec.needsId && action.id) params.set("id", action.id.trim());
  return { ok: true, url: `${DEEP_LINK_SCHEME}://open?${params.toString()}` };
}

/** Build an `import?code=` link for a container code - the shape every
 * challenge, setup pack and preset share flow produces (issue #498). Returns
 * `null` rather than a broken link when there is no code to carry. */
export function buildImportCodeLink(code: string): string | null {
  const result = buildDeepLink({
    kind: "import",
    source: { type: "code", code },
  });
  return result.ok ? result.url : null;
}

/** Build an `open?screen=map&id=` link for a map, by its exact name (issue
 * #286). A final `.` is written as `%2E`, because chat leaves trailing
 * punctuation out of a link and would otherwise name a different map. */
export function buildMapLink(mapName: string): string | null {
  const result = buildDeepLink({ kind: "open", screen: "map", id: mapName });
  return result.ok ? result.url.replace(/\.$/, "%2E") : null;
}

/** Build a `room?address=&port=` link for a room somebody is hosting themselves
 * (issue #1612), which is a nicer way of saying the address and port a host
 * would otherwise be reading out. Returns `null` rather than a broken link. */
export function buildRoomLink(address: string, port: number): string | null {
  const result = buildDeepLink({ kind: "room", address, port });
  return result.ok ? result.url : null;
}

/** Build a `join?server=&battle=` link for a hosted battle (issue #498).
 * Returns `null` rather than a broken link when the server or battle id can't
 * be resolved. */
export function buildJoinLink(
  server: string | null | undefined,
  battle: string | null | undefined,
): string | null {
  if (!server || !battle) return null;
  const result = buildDeepLink({ kind: "join", server, battle });
  return result.ok ? result.url : null;
}
