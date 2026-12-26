import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Input } from "@picoframe/frame";
import { X } from "lucide-react";
import { type KeyboardEvent, useState } from "react";
import { HelpPopover } from "@/components/HelpPopover";
import { isMac } from "@/lego/shortcuts";
import { type BindingSource, bindingsFor, type Keymap } from "../../keymap";

/** What a source badge says, in the player's terms rather than ours. */
const SOURCE_LABEL: Record<BindingSource, MessageDescriptor> = {
  engine: msg`engine default`,
  game: msg`from the game`,
  user: msg`you changed this`,
};

/**
 * `event.key` to the engine's key names. Everything not here goes through
 * lowercasing, which is right for letters, digits and punctuation that Shift
 * and Option did not change.
 */
const EVENT_KEY_NAMES: Record<string, string> = {
  Escape: "esc",
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  PageUp: "pageup",
  PageDown: "pagedown",
  " ": "space",
  Backspace: "backspace",
  Enter: "enter",
  Tab: "tab",
  Delete: "delete",
  Insert: "insert",
  Home: "home",
  End: "end",
  CapsLock: "capslock",
  Dead: "~",
};

/** `event.code` on the number pad to the engine's names, past the digits. */
const NUMPAD_NAMES: Record<string, string> = {
  NumpadAdd: "numpad+",
  NumpadSubtract: "numpad-",
  NumpadMultiply: "numpad*",
  NumpadDivide: "numpad/",
  NumpadDecimal: "numpad.",
  NumpadEqual: "numpad=",
  NumpadEnter: "numpad_enter",
};

/**
 * The symbol keys by `event.code`: the engine's name, what Shift types there on
 * a US or UK keyboard, and the engine's name for the place.
 */
const SYMBOL_KEYS: Record<string, [name: string, shifted: string, sc: string]> =
  {
    Backquote: ["~", "~¬", "sc_`"],
    Minus: ["-", "_", "sc_-"],
    Equal: ["=", "+", "sc_="],
    BracketLeft: ["[", "{", "sc_["],
    BracketRight: ["]", "}", "sc_]"],
    Backslash: ["\\", "|", "sc_\\"],
    Semicolon: [";", ":", "sc_;"],
    Quote: ["'", '"@', "sc_'"],
    Comma: [",", "<", "sc_comma"],
    Period: [".", ">", "sc_."],
    Slash: ["/", "?", "sc_/"],
  };

/**
 * The key under a character that Shift or Option changed, or null when the
 * event does not say.
 *
 * The engine matches the character the key types on its own. On a US or UK
 * keyboard that follows from the key's place. When Shift typed something those
 * do not, the layout is another one, so the key is named by its place, which
 * the engine also matches.
 */
function keyByPlace(e: KeyboardEvent, option: boolean): string | null {
  if (e.code === "Space") return "space";
  if (e.code === "IntlBackslash") return "sc_nonusbackslash";
  const [, letter] = /^Key([A-Z])$/.exec(e.code) ?? [];
  if (letter) {
    if (!option) return `sc_${letter.toLowerCase()}`;
    // WebKit gives the layout's own letter here, whatever Option typed.
    const own = e.keyCode >= 65 && e.keyCode <= 90;
    return (own ? String.fromCharCode(e.keyCode) : letter).toLowerCase();
  }
  const [, digit] = /^Digit(\d)$/.exec(e.code) ?? [];
  if (digit) return option || !/^\d$/.test(e.key) ? digit : `sc_${digit}`;
  const symbol = SYMBOL_KEYS[e.code];
  if (!symbol) return null;
  const [name, shifted, sc] = symbol;
  return option || shifted.includes(e.key) ? name : sc;
}

/** The engine's name for the key that was pressed, without its modifiers. */
function keyNameFromEvent(e: KeyboardEvent): string {
  const [, digit] = /^Numpad(\d)$/.exec(e.code) ?? [];
  if (digit) return `numpad${digit}`;
  const numpad = NUMPAD_NAMES[e.code];
  if (numpad) return numpad;

  // Alt types other characters on macOS, and with Ctrl, as AltGr, on Windows.
  const option = e.altKey && (isMac() || e.ctrlKey);
  if ((e.shiftKey || option) && !/^[a-z]$/i.test(e.key)) {
    const key = keyByPlace(e, option);
    if (key) return key;
  }
  return EVENT_KEY_NAMES[e.key] ?? e.key.toLowerCase();
}

/** The keyset a key press describes, or null while only modifiers are down. */
function keySetFromEvent(e: KeyboardEvent): string | null {
  if (["Control", "Alt", "Shift", "Meta"].includes(e.key)) return null;
  return (
    (e.altKey ? "Alt+" : "") +
    (e.ctrlKey ? "Ctrl+" : "") +
    (e.metaKey ? "Meta+" : "") +
    (e.shiftKey ? "Shift+" : "") +
    keyNameFromEvent(e)
  );
}

/**
 * One keyset: what it does, and the controls to change it.
 *
 * Capture is a field inside this panel rather than a mode the page is in, so a
 * player can read the keyboard while binding and never wonders whether their
 * next keystroke is about to be swallowed.
 */
export function KeyBindingEditor({
  keymap,
  keys,
  onAdd,
  onRemove,
  onReset,
  onRebind,
}: {
  keymap: Keymap;
  keys: string;
  onAdd: (action: string) => void;
  onRemove: (action: string) => void;
  onReset: () => void;
  /** Move every action on this keyset to another one. */
  onRebind: (nextKeys: string) => void;
}) {
  const { t, i18n } = useLingui();
  const [action, setAction] = useState("");
  const [capturing, setCapturing] = useState(false);

  const bindings = bindingsFor(keymap, keys);
  const baseline = keymap.baseline.filter((b) => b.keys === keys);
  const changed =
    bindings.length !== baseline.length ||
    bindings.some((b, i) => b.action !== baseline[i]?.action);

  function onCapture(e: KeyboardEvent) {
    e.preventDefault();
    const next = keySetFromEvent(e);
    if (!next) return;
    setCapturing(false);
    if (next !== keys) onRebind(next);
  }

  return (
    <div className="space-y-3 rounded-md border border-border p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1">
          <h3 className="truncate font-mono text-sm font-medium">{keys}</h3>
          {bindings.length > 1 ? (
            <HelpPopover label={t`About keys with more than one action`}>
              <Trans>
                The engine tries these in order and runs the first one that
                applies, which is how one key can mean two things.
              </Trans>
            </HelpPopover>
          ) : null}
        </div>
        <div className="flex gap-2">
          {capturing ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setCapturing(false)}
            >
              <Trans>Cancel</Trans>
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setCapturing(true)}
            >
              <Trans>Press a key</Trans>
            </Button>
          )}
          {changed ? (
            <Button size="sm" variant="ghost" onClick={onReset}>
              <Trans>Reset</Trans>
            </Button>
          ) : null}
        </div>
      </div>

      {capturing ? (
        <Input
          readOnly
          autoFocus
          value=""
          onKeyDown={onCapture}
          placeholder={t`Press the keys you want. Escape binds Escape, so use Cancel to back out.`}
          className="text-xs"
        />
      ) : null}

      {bindings.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <Trans>Nothing is bound to this key.</Trans>
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {bindings.map((b) => {
            const bound = b.action;
            const removeLabel = t`Remove ${bound}`;
            return (
              <li
                key={`${b.keys} ${b.action}`}
                className="flex items-center gap-3 py-1 ps-3 pe-1"
              >
                <span className="min-w-0 flex-1 truncate font-mono text-xs">
                  {b.action}
                </span>
                <span className="shrink-0 text-[11px] text-muted-foreground">
                  {i18n._(SOURCE_LABEL[b.source])}
                </span>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-7 shrink-0 text-muted-foreground hover:text-foreground"
                  onClick={() => onRemove(b.action)}
                  aria-label={removeLabel}
                  title={removeLabel}
                >
                  <X className="size-3.5" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!action.trim()) return;
          onAdd(action.trim());
          setAction("");
        }}
      >
        <Input
          value={action}
          onChange={(e) => setAction(e.target.value)}
          placeholder={t`Another action for this key, e.g. areaattack`}
          aria-label={t`Action to add`}
          className="font-mono text-xs"
        />
        <Button type="submit" size="sm" disabled={!action.trim()}>
          <Trans>Add</Trans>
        </Button>
      </form>
    </div>
  );
}
