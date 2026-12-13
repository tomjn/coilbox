import { t } from "@lingui/core/macro";

/**
 * Turn a validated deep-link action into a concrete plan the handler can confirm
 * and then carry out (issue #388). Pure and app-state-free, so the trust-boundary
 * decisions (what an import is, whether this build can read it, where it routes)
 * are unit-testable directly.
 *
 * Import payloads pass through `identify()` from `../container/container.ts`,
 * which is the canonical validation gate: an `unknown` payload is rejected here,
 * a `newer` one is carried through with a warning, and a recognised one is routed
 * to the matching importer page. Each importer re-decodes and re-validates the
 * code itself (via `ResolveContentGate`, issue #387), so this is a pre-flight
 * check for the confirm dialog, not a replacement for the importer's own gate.
 */

import {
  asContainer,
  type Compatibility,
  type ContainerKind,
  decodeContainerText,
  identify,
} from "../container/container";
import { type ContainerPhraseKey, containerKindName } from "../container/names";
import { type OpenScreen, openScreenRoute } from "./parse";

/** Where a recognised import code should be sent, plus what to tell the user. */
export interface ImportPlan {
  kind: ContainerKind;
  version: number;
  compatibility: Compatibility;
  warnings: string[];
  /** The importer route, with the code carried as a `?import=` query param so
   * the target page runs its own decode plus `ResolveContentGate` flow. */
  route: string;
  /** A friendly noun for the confirm dialog, for example "warpath challenge". */
  label: string;
  /** Which noun phrase names it, with its article, in the confirm dialog. */
  phrase: ContainerPhraseKey;
  /** What happens after the user agrees, when it is not the usual "the importer
   * resolves missing content and saves". Set for a kind that lands in the import
   * box instead of an importer. */
  detail?: string;
}

export type PrepareImportResult =
  | { ok: true; plan: ImportPlan }
  | { ok: false; reason: string };

/** Read a challenge container's game mode (`conquest` or `warpath`) so the code
 * routes to the right importer. Returns null when it is not a challenge. */
function challengeMode(code: string): "conquest" | "warpath" | null {
  const value = decodeContainerText(code);
  const container = asContainer(value);
  const payload = container?.payload as { mode?: unknown } | undefined;
  if (payload?.mode === "conquest") return "conquest";
  if (payload?.mode === "warpath") return "warpath";
  return null;
}

/** Carry the code to an importer route as a query param, url-encoded. */
function importRoute(base: string, code: string): string {
  return `${base}?import=${encodeURIComponent(code)}`;
}

/**
 * Gate an inline import code and resolve where it should go. Rejects an
 * unrecognised or unsupported payload, warns on a newer-version one, and maps a
 * recognised payload to its importer route. `campaign` is recognised but has no
 * code-import screen (it imports from a file), so it routes to the import box
 * (issue #1333), which names it and says where a campaign goes.
 *
 * A scenario routes to the player-facing Scenarios list rather than the builder,
 * because the builder is advanced-gated and a player handed a link has no reason
 * to be an author (issue #1336, following #861).
 */
export function prepareImport(code: string): PrepareImportResult {
  const id = identify(code);

  if (id.kind === "unknown") {
    // A newer-version container of an unknown kind still carries a hint.
    if (id.warnings.length > 0) return { ok: false, reason: id.warnings[0] };
    return { ok: false, reason: t`This link is not a coilbox import.` };
  }

  const base: Partial<ImportPlan> = {
    kind: id.kind,
    version: id.version,
    compatibility: id.compatibility,
    warnings: id.warnings,
  };

  switch (id.kind) {
    case "preset":
      return {
        ok: true,
        plan: {
          ...(base as ImportPlan),
          route: importRoute("/play/skirmish", code),
          label: containerKindName("preset"),
          phrase: "preset",
        },
      };
    case "challenge": {
      const mode = challengeMode(code);
      if (mode) {
        return {
          ok: true,
          plan: {
            ...(base as ImportPlan),
            route: importRoute(
              mode === "conquest" ? "/conquest" : "/warpath",
              code,
            ),
            // The mode in front of the kind's own name: the difference between
            // a galactic conquest and a warpath run is the whole of what a
            // reader wants from this sentence.
            label: `${mode} ${containerKindName("challenge")}`,
            phrase: `${mode}-challenge`,
          },
        };
      }
      return {
        ok: false,
        reason: t`This challenge link is for an unknown game mode.`,
      };
    }
    case "setup-pack":
      return {
        ok: true,
        plan: {
          ...(base as ImportPlan),
          route: importRoute("/library/maps", code),
          label: containerKindName("setup-pack"),
          phrase: "setup-pack",
        },
      };
    case "campaign":
      // A campaign has no code importer, so it lands in the import box (issue
      // #1333), which names it and says where a campaign file goes. That beats
      // the toast this used to be: a toast disappears and takes the code with
      // it, and the box keeps both on screen.
      return {
        ok: true,
        plan: {
          ...(base as ImportPlan),
          route: importRoute("/settings/import", code),
          label: containerKindName("campaign"),
          phrase: "campaign",
          detail: t`It opens in the import box, which says where a campaign goes.`,
        },
      };
    case "scenario":
      return {
        ok: true,
        plan: {
          ...(base as ImportPlan),
          route: importRoute("/scenarios", code),
          label: containerKindName("scenario"),
          phrase: "scenario",
        },
      };
    case "blueprint":
      // The blueprint library (issue #1415) is where a layout lives on its own,
      // so a shared one lands there rather than in the scenario that used to be
      // the only thing able to hold it. Its import drawer runs the same game and
      // unit checks a pasted code gets, because a layout is only worth taking if
      // the units it names are units you have (issue #1444).
      return {
        ok: true,
        plan: {
          ...(base as ImportPlan),
          route: importRoute("/library/blueprints", code),
          label: containerKindName("blueprint"),
          phrase: "blueprint",
        },
      };
    case "keymap":
      // The editor is where a keymap is read and written, so a shared one lands
      // there loaded rather than saved: nothing touches uikeys.txt until the
      // person who followed the link presses Save.
      return {
        ok: true,
        plan: {
          ...(base as ImportPlan),
          route: importRoute("/settings/engine-keybinds", code),
          label: containerKindName("keymap"),
          phrase: "keymap",
          detail: t`It opens in the keybinds editor, unsaved.`,
        },
      };
    case "mod-project":
      // The projects list is where a tweak project is saved, so a shared one
      // lands there and the page opens what it made (issue #2696). That page is
      // behind the unit tools toggle, which the detail says, because somebody who has it
      // off is sent home by the route's gate rather than shown the project.
      return {
        ok: true,
        plan: {
          ...(base as ImportPlan),
          route: importRoute("/workshop", code),
          label: containerKindName("mod-project"),
          phrase: "mod-project",
          detail: t`It is saved to Unit tweaks and opened, which needs Unit tools turned on in Settings.`,
        },
      };
    case "module":
      // The parts page lists every module, so a shared one is added there
      // (#3272). Like Unit tweaks it is behind the unit tools toggle.
      return {
        ok: true,
        plan: {
          ...(base as ImportPlan),
          route: importRoute("/lego/parts", code),
          label: containerKindName("module"),
          phrase: "module",
          detail: t`It is added to your compound parts, which needs Unit tools turned on in Settings.`,
        },
      };
  }
}

/** A friendly one-line summary of what an `open` link will do, for the confirm
 * dialog. */
export function describeOpen(action: {
  screen: OpenScreen;
  id?: string;
}): string {
  const route = openScreenRoute(action);
  const id = action.id ?? "";
  switch (action.screen) {
    case "map":
      return t`Open the map "${id}".`;
    case "game":
      return t`Open the game "${id}".`;
    case "replay":
      return t`Open the replay "${id}".`;
    case "conquest":
      return t`Open Conquest.`;
    case "warpath":
      return t`Open Warpath.`;
    case "battles":
      return t`Open the battle list.`;
    case "chat":
      return t`Open chat.`;
    default:
      return t`Open ${route}.`;
  }
}
