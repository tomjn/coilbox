import type { MessageDescriptor } from "@lingui/core";
import { t as coreT, msg, plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, cn, useTheme } from "@picoframe/frame";
import {
  ArrowUp,
  Bold,
  Bot,
  Code,
  Italic,
  List,
  Strikethrough,
  TextQuote,
} from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
} from "@/components/ui/message-scroller";
import { Textarea } from "@/components/ui/textarea";
import { describeError } from "@/i18n/uiError";
import { formatDate, formatTime as formatLocaleTime } from "@/lib/format";
import { readableTeamTextColor } from "@/lib/teamColor";
import type { ChatMsg } from "../bindings";
import { NameMarkIcon } from "../NameMarkIcon";
import { NAME_MARK_CLASS, type NameMark } from "../nameMark";
import { ChatLinkCards } from "./ChatLinkCards";
import { composeDraft } from "./compose";
import { EmojiPicker } from "./EmojiPicker";
import { type EmojiEntry, loadEmoji, shortcodeIndex } from "./emoji";
import {
  applyEmoji,
  closedShortcode,
  emojiMatches,
  emojiQuery,
} from "./emojiMenu";
import { FormattedText, type NameHighlight } from "./FormattedText";
import { type Format, formatSelection, listContinuation } from "./formatting";
import { stripIrcFormatting } from "./ircFormatting";
import { isBareAnimationLink } from "./linkCards";
import { applyMention, mentionMatches, mentionQuery } from "./mentionMenu";
import { foldNotices, summariseNotices } from "./noticeRuns";
import { PRESENCE_META, type Presence } from "./presence";
import { completeNick, type TabCycle } from "./tabComplete";

/** Format a unix-millis timestamp as a short local time (blank when absent). */
function formatTime(at: number): string {
  if (!at) return "";
  return formatLocaleTime(new Date(at), {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** A join or leave line with its time after it, as small as a bubble's time.
 * A folded run gives the times of its first and last notice. */
function NoticeLine({
  from,
  to,
  children,
}: {
  from: number;
  to: number;
  children: ReactNode;
}) {
  const start = formatTime(from);
  const end = formatTime(to);
  const time = start === end ? start : `${start} - ${end}`;
  return (
    <div className="flex items-baseline gap-2 px-1 py-0.5 text-xs text-muted-foreground">
      <div className="min-w-0 text-left">{children}</div>
      {time && <span className="shrink-0 select-none text-[10px]">{time}</span>}
    </div>
  );
}

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

/** Label a unix-millis timestamp as a calendar day, spelled out in full so a
 * line from a channel's backlog can't be mistaken for one from today. */
function formatDay(at: number): string {
  const d = new Date(at);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (sameDay(d, today)) return coreT`Today`;
  if (sameDay(d, yesterday)) return coreT`Yesterday`;
  return formatDate(d, {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/** Whether a day divider belongs above `m`. True for the first dated message, so
 * a conversation always opens with the day it starts on. Messages with no
 * timestamp (`at === 0`) can't place themselves on a day, so they never divide. */
function dayChanged(prev: ChatMsg | undefined, m: ChatMsg): boolean {
  if (!m.at) return false;
  if (prev == null || !prev.at) return true;
  return !sameDay(new Date(prev.at), new Date(m.at));
}

/** The composer's formatting buttons, in toolbar order. Only the formats
 * `parseMessage` tokenizes: a button for markup we don't render would be a
 * button that appears to do nothing. */
const FORMAT_BUTTONS: {
  format: Format;
  label: MessageDescriptor;
  Icon: typeof Bold;
}[] = [
  { format: "bold", label: msg`Bold`, Icon: Bold },
  { format: "italic", label: msg`Italic`, Icon: Italic },
  { format: "strike", label: msg`Strikethrough`, Icon: Strikethrough },
  {
    format: "code",
    label: msg({ message: "Code", context: "text style" }),
    Icon: Code,
  },
  { format: "quote", label: msg`Quote`, Icon: TextQuote },
  { format: "bullet", label: msg`Bullet list`, Icon: List },
];

/** A row of the composer's autocomplete menu. The two triggers share the menu
 * because they can't both be open: the caret is in one token at a time. */
type MenuOption =
  | { kind: "mention"; key: string; name: string }
  | { kind: "emoji"; key: string; entry: EmojiEntry };

/** Messages within this window from one sender are visually grouped. */
const GROUP_WINDOW_MS = 5 * 60_000;

/** A message bubble's widest size: 85% of the pane, or 80 characters of text,
 * whichever is narrower. `ch` is the width of "0" in the bubble's own font, so
 * the cap follows the font size and the UI zoom. The 1.5rem is the bubble's
 * `px-3` padding on both sides, which `max-width` counts, so the text itself
 * gets the 80 characters. 80 is a judgement inside the 45 to 90 characters per
 * line that is commonly advised for body text, not a measurement. */
const BUBBLE_MAX_WIDTH = "max-w-[min(85%,calc(80ch_+_1.5rem))]";

/** join/leave/system render as centered notices and never group. */
const isNotice = (k: ChatMsg["kind"]) =>
  k === "join" || k === "leave" || k === "system";

/** How many names one part of a folded run of notices spells out before it
 * counts the rest. A reading choice, with the full list in the tooltip. */
const NOTICE_NAMES_SHOWN = 4;

/** `/me` action / emote messages render as a distinct `* user text` line. */
const isAction = (k: ChatMsg["kind"]) => k === "saidEx";

/**
 * Whether `b` should be grouped under `a`: same sender, close in time, neither a
 * notice nor an action. SPADS dumps command lists / stats tables as a burst of
 * separate messages, so grouping collapses the per-message name into one.
 */
function grouped(a: ChatMsg, b: ChatMsg): boolean {
  if (isNotice(a.kind) || isNotice(b.kind)) return false;
  if (isAction(a.kind) || isAction(b.kind)) return false;
  if (a.from !== b.from) return false;
  // A run that straddles midnight is about to be split by a day divider, so it
  // can't group across one - the window alone would let 23:59 and 00:01 group.
  if (dayChanged(a, b)) return false;
  return Math.abs(b.at - a.at) <= GROUP_WINDOW_MS;
}

export interface ChatPaneProps {
  title: string;
  subtitle?: string;
  /** Show a bot glyph before the title (e.g. a DM with an autohost). */
  titleIsBot?: boolean;
  /** Presence dot + label for a single-subject conversation (DMs); omit
   * otherwise. Richer than online/offline: away/in-battle/in-game too. */
  titlePresence?: Presence;
  messages: ChatMsg[];
  /** The logged-in username, used to right-align our own messages. */
  currentUser?: string | null;
  onSend: (text: string) => void | Promise<void>;
  /** Top-bar action buttons (e.g. a members toggle). */
  headerActions?: ReactNode;
  /** Optional per-sender accent colour (`#rrggbb`), e.g. a battle player's team
   * colour. Returns undefined when the sender has no colour (channels/DMs). */
  senderColor?: (from: string) => string | undefined;
  /** Who a sender is to the player (themselves, a friend, in their party),
   * shown as a labelled glyph after the name (issue #336). The name takes the
   * mark's colour only when it has no team colour, so in a battle the name
   * still says which side somebody is on and the glyph says who they are. */
  markFor?: (from: string) => NameMark | null;
  /** Whether a sender is a bot account (SPADS autohosts included), marked with a
   * bot glyph before the name. Returns false for humans / unknown senders. */
  isBot?: (from: string) => boolean;
  /** Whether a message matches the user's highlight words / own-username (issue
   * #193). Matched bubbles get an accent ring. Defaults to never when omitted. */
  isHighlighted?: (m: ChatMsg) => boolean;
  /** `full` fills the viewport column; `embedded` fits a smaller host box. */
  variant?: "full" | "embedded";
  emptyState?: ReactNode;
  disabled?: boolean;
  /** Nick candidates for Tab-completion (channel/battle members, DM peer).
   * Omit to disable completion (Tab keeps its default focus behaviour). */
  completions?: string[];
  /** The longest one message may be on this connection, where the protocol
   * caps it (Tachyon does, at 512). Omit where it does not. */
  maxChars?: number | null;
  /** Charge a draft's lines to the connection's flood allowance, returning why
   * it can't be sent yet, or null to send it. Omit where nothing is charged. */
  chargeSend?: (lines: string[]) => string | null;
  /** Extra content under one message's bubble, for a chat line a client-side
   * command recognises, e.g. a `!map <name>` suggestion the host can Accept
   * (issue #2795), or Accept/Reject on a `!balance`/`!lock` request in a
   * direct room (issue #2871). Only the battle room passes this. The hub and
   * DM panes leave it unset. Returns nothing for a message with no action to
   * offer. The message's own bubble text is never touched by this: the
   * command stays exactly as sent, so selecting or copying the line (or
   * dragging across several) still yields the literal command, which is how
   * players learn autohost commands in the first place. */
  messageAction?: (m: ChatMsg) => ReactNode;
  /** Usernames currently in the battle, so a bot's own message can highlight
   * the player names inside it (issue #3189), e.g. an autohost vote line.
   * Only bot-sent messages are searched. Omit outside a battle's chat. */
  battleMemberNames?: string[];
}

/**
 * The reusable chat surface: a top bar, an auto-scrolling message list, and a
 * bottom composer. Presentational only - it imports no store, so the hub and the
 * future battle GUI render the identical component for visual consistency.
 */
/**
 * Scrolls the log to the newest message each time `sent` goes up, so sending
 * from the composer brings a reader who scrolled up back to the bottom and
 * resumes following. Draws nothing. It sits inside the provider because the
 * composer is outside it.
 */
function ScrollToEndOnSend({ sent }: { sent: number }) {
  const { scrollToEnd } = useMessageScroller();
  useEffect(() => {
    if (sent > 0) scrollToEnd({ behavior: "auto" });
  }, [sent, scrollToEnd]);
  return null;
}

export function ChatPane({
  title,
  subtitle,
  titleIsBot = false,
  titlePresence,
  messages,
  currentUser,
  onSend,
  headerActions,
  senderColor,
  markFor,
  isBot,
  isHighlighted,
  variant = "full",
  emptyState,
  disabled = false,
  completions,
  maxChars = null,
  chargeSend,
  messageAction,
  battleMemberNames,
}: ChatPaneProps) {
  const { t, i18n } = useLingui();
  const { resolved: theme } = useTheme();
  /** A sender's team colour as readable text, or undefined outside a battle. */
  const teamColour = (from: string) => {
    const raw = senderColor?.(from);
    return raw ? readableTeamTextColor(raw, theme) : undefined;
  };
  // Highlight the battle's own players inside a bot's message (issue #3189),
  // e.g. an autohost vote line naming who it's talking about. Each matched
  // name is drawn in that player's own readable colour (issue #3197), the
  // same way a sender's name is drawn elsewhere in this pane. Non-bot senders
  // never get this: it is autohost output that reads as plain text today.
  const nameHighlightFor = (bot: boolean): NameHighlight | undefined =>
    bot && battleMemberNames
      ? {
          names: battleMemberNames,
          colorFor: (name: string) => {
            const raw = senderColor?.(name);
            return raw ? readableTeamTextColor(raw, theme) : undefined;
          },
        }
      : undefined;
  // Runs of join and leave notices fold into one row each, so prev and next
  // below are rows, not messages.
  const rows = useMemo(() => foldNotices(messages), [messages]);
  // Who an `@name` chip may name: the people in this conversation and you
  // (issue #5284). Undefined where the pane has no member list.
  const roomNames = completions ?? battleMemberNames;
  const mentionable = useMemo(
    () => (roomNames && currentUser ? [...roomNames, currentUser] : roomNames),
    [roomNames, currentUser],
  );
  /** One part of a folded run: "alice, bob and 3 others joined". */
  const noticePart = (names: string[], id: string, verb: string): ReactNode => {
    if (names.length === 0) return null;
    // One more than the cap is spelled out too, since "and 1 other" is no
    // shorter than the name it hides.
    const shown =
      names.length > NOTICE_NAMES_SHOWN + 1
        ? names.slice(0, NOTICE_NAMES_SHOWN)
        : names;
    const hidden = names.length - shown.length;
    return (
      <span key={id} title={hidden > 0 ? names.join(", ") : undefined}>
        {shown.map((name, i) => {
          const mark = markFor?.(name) ?? null;
          const color = teamColour(name);
          return (
            <span key={name}>
              {i > 0 &&
                (i === shown.length - 1 && hidden === 0 ? ` ${t`and`} ` : ", ")}
              <span
                className={cn(
                  "font-medium",
                  !color && mark && NAME_MARK_CLASS[mark],
                )}
                style={color ? { color } : undefined}
              >
                {name}
              </span>
              {mark && (
                <NameMarkIcon
                  mark={mark}
                  className="ml-1 inline size-3 align-text-bottom"
                />
              )}
            </span>
          );
        })}
        {hidden > 0 &&
          ` ${plural(hidden, { one: "and # other", other: "and # others" })}`}{" "}
        {verb}.{" "}
      </span>
    );
  };
  const [draft, setDraft] = useState("");
  const [sendError, setSendError] = useState<string | null>(null);
  /** How many times the composer has sent, which scrolls the log to the end. */
  const [sent, setSent] = useState(0);
  // Tab-completion: cycle state persists across Tabs; the input element and a
  // pending selection let us restore the caret after the controlled re-render.
  // A range rather than an offset because the formatting buttons re-select the
  // text they wrapped, so it can be typed over or wrapped again.
  const cycleRef = useRef<TabCycle | null>(null);
  const inputElRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingSelectionRef = useRef<[number, number] | null>(null);
  // Autocomplete menu: the caret drives which token (if any) is being typed -
  // an `@` mention (#279) or a `:` emoji shortcode (#283). `dismissedAt`
  // remembers the token Escape closed so it stays closed until the user starts a
  // different one.
  const [caret, setCaret] = useState(0);
  const [menuIndex, setMenuIndex] = useState(0);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const listId = useId();
  // The emoji dataset is ~600k of JSON, so it loads on demand rather than with
  // the app. A colon in the draft is the earliest hint we get: waiting for the
  // menu's own threshold would leave a fully typed `:tada:` racing the load.
  const [emojis, setEmojis] = useState<EmojiEntry[]>([]);
  const wantsEmoji = draft.includes(":");
  useEffect(() => {
    if (!wantsEmoji) return;
    let live = true;
    loadEmoji().then((loaded) => {
      if (live) setEmojis(loaded);
    });
    return () => {
      live = false;
    };
  }, [wantsEmoji]);
  const shortcodes = useMemo(() => shortcodeIndex(emojis), [emojis]);

  // Mentions win a tie: `completions` is a real list of people in the room,
  // where an emoji is only ever a suggestion.
  const mention =
    completions && completions.length > 0 ? mentionQuery(draft, caret) : null;
  const emojiToken = mention ? null : emojiQuery(draft, caret);
  const token = mention ?? emojiToken;
  const live = token != null && token.start !== dismissedAt;
  let options: MenuOption[] = [];
  if (live && mention) {
    options = mentionMatches(mention.query, completions ?? []).map((name) => ({
      kind: "mention",
      key: name,
      name,
    }));
  } else if (live && emojiToken) {
    options = emojiMatches(emojiToken.query, emojis).map((entry) => ({
      kind: "emoji",
      key: entry.unicode,
      entry,
    }));
  }
  const menuOpen = options.length > 0;
  const active = menuOpen ? Math.min(menuIndex, options.length - 1) : 0;

  // Restart the selection at the top whenever the token being typed changes, so
  // the first match is always the default Enter/Tab target. Leaving the token
  // also clears an Escape dismissal, so a later `@` at the same offset (the old
  // one deleted and retyped) opens the menu again.
  const queryKey = token ? `${token.start}:${token.query}` : null;
  useEffect(() => {
    setMenuIndex(0);
    if (queryKey == null) setDismissedAt(null);
  }, [queryKey]);

  // Runs every render to apply a queued caret move from Tab-completion or a
  // toolbar insert (the controlled input resets the caret to the end on each
  // change), then clears it.
  useEffect(() => {
    if (pendingSelectionRef.current != null && inputElRef.current) {
      const [start, end] = pendingSelectionRef.current;
      inputElRef.current.setSelectionRange(start, end);
      pendingSelectionRef.current = null;
    }
  });

  // Grow the composer with its content up to the max height the class sets,
  // then let it scroll. Measured rather than left to `field-sizing: content`,
  // which the three webviews we ship on don't support alike. Reset to `auto`
  // first so the box also shrinks back (e.g. once a send clears the draft).
  // biome-ignore lint/correctness/useExhaustiveDependencies: remeasured when the draft changes, which is what changes the height
  useEffect(() => {
    const el = inputElRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);

  function onTab(el: HTMLTextAreaElement): boolean {
    if (!completions || completions.length === 0) return false;
    const cursor = el.selectionStart ?? draft.length;
    const result = completeNick(draft, cursor, completions, cycleRef.current);
    if (!result) return false;
    cycleRef.current = result.cycle;
    pendingSelectionRef.current = [result.cursor, result.cursor];
    setDraft(result.value);
    return true;
  }

  /** Insert `option` over the token being typed, which closes the menu. */
  function insertOption(option: MenuOption) {
    if (!token) return;
    const result =
      option.kind === "mention"
        ? applyMention(draft, token.start, caret, option.name)
        : applyEmoji(draft, token.start, caret, option.entry.unicode);
    cycleRef.current = null;
    pendingSelectionRef.current = [result.cursor, result.cursor];
    setDraft(result.value);
    setCaret(result.cursor);
    inputElRef.current?.focus();
  }

  /** Take a change from the textarea, substituting a `:shortcode:` the user has
   * just closed. Typing one out in full is the other half of the menu: someone
   * who knows `:tada:` shouldn't have to look at a list to get 🎉. An unknown
   * shortcode is left exactly as typed. */
  function onDraftChange(value: string, cursor: number) {
    const closed = closedShortcode(value, cursor);
    const unicode = closed && shortcodes.get(closed.name);
    if (closed && unicode) {
      const result = applyEmoji(value, closed.start, cursor, unicode);
      cycleRef.current = null;
      pendingSelectionRef.current = [result.cursor, result.cursor];
      setDraft(result.value);
      setCaret(result.cursor);
      return;
    }
    setDraft(value);
    setCaret(cursor);
  }

  /** Insert a picked emoji over the composer's selection. The picker takes focus
   * while it's open, so the caret is wherever the draft was left. */
  function insertEmoji(unicode: string) {
    const el = inputElRef.current;
    const start = el?.selectionStart ?? draft.length;
    const end = el?.selectionEnd ?? start;
    const result = applyEmoji(draft, start, end, unicode);
    cycleRef.current = null;
    pendingSelectionRef.current = [result.cursor, result.cursor];
    setDraft(result.value);
    setCaret(result.cursor);
    el?.focus();
  }

  /** Break the line and open the next one with `marker`, replacing whatever was
   * selected the way a plain newline would. */
  function continueList(el: HTMLTextAreaElement, marker: string) {
    const start = el.selectionStart ?? draft.length;
    const end = el.selectionEnd ?? start;
    const inserted = `\n${marker}`;
    const caret = start + inserted.length;
    cycleRef.current = null;
    pendingSelectionRef.current = [caret, caret];
    setDraft(draft.slice(0, start) + inserted + draft.slice(end));
    setCaret(caret);
  }

  /** Format the composer's selection, keeping the formatted text selected so it
   * can be typed over or formatted again. */
  function applyFormat(format: Format) {
    const el = inputElRef.current;
    if (!el || disabled) return;
    const start = el.selectionStart ?? draft.length;
    const end = el.selectionEnd ?? start;
    const result = formatSelection(draft, start, end, format);
    cycleRef.current = null;
    pendingSelectionRef.current = [result.start, result.end];
    setDraft(result.value);
    setCaret(result.end);
    el.focus();
  }

  async function submit() {
    if (disabled) return;
    const composed = composeDraft(draft, maxChars);
    if (composed.kind === "error") {
      setSendError(composed.reason);
      return;
    }
    const lines = composed.lines;
    if (lines.length === 0) return;
    const refusal = chargeSend?.(lines);
    if (refusal) {
      setSendError(refusal);
      return;
    }
    setDraft("");
    setSendError(null);
    setSent((n) => n + 1);
    // One command per line, awaited in turn: concurrent sends can reach the
    // socket out of order and scramble the message. On a failure only the lines
    // that never went out are restored - putting the whole draft back would
    // duplicate the published ones on the next Enter.
    for (const [i, line] of lines.entries()) {
      try {
        await onSend(line);
      } catch (e) {
        setDraft(lines.slice(i).join("\n"));
        setSendError(describeError(e));
        return;
      }
    }
  }

  return (
    <section
      className={
        variant === "full"
          ? "flex min-w-0 flex-1 flex-col"
          : "flex min-h-0 flex-col rounded-md border border-border"
      }
    >
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold">
            {titleIsBot && (
              <Bot className="size-4 shrink-0" aria-label={t`Bot`} />
            )}
            <span className="truncate">{title}</span>
          </h2>
          {(subtitle || titlePresence) && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              {titlePresence && (
                <span
                  role="img"
                  className={cn(
                    "size-2 shrink-0 rounded-full",
                    PRESENCE_META[titlePresence].dotClass,
                  )}
                  aria-label={PRESENCE_META[titlePresence].label}
                  title={PRESENCE_META[titlePresence].label}
                />
              )}
              <span className="truncate">
                {subtitle ??
                  (titlePresence ? PRESENCE_META[titlePresence].label : null)}
              </span>
            </p>
          )}
        </div>
        {headerActions && (
          <div className="flex shrink-0 items-center gap-1">
            {headerActions}
          </div>
        )}
      </header>

      {/* Auto-scrolling log: pins to the newest message only while the reader is
          already at the bottom, and surfaces a scroll-to-latest button otherwise
          (via @shadcn/react's headless message-scroller). */}
      <MessageScrollerProvider autoScroll>
        <ScrollToEndOnSend sent={sent} />
        <MessageScroller className="min-h-0 flex-1">
          <MessageScrollerViewport className="px-4 py-3">
            <MessageScrollerContent>
              {messages.length === 0
                ? (emptyState ?? (
                    <p className="text-sm text-muted-foreground">
                      <Trans>No messages yet.</Trans>
                    </p>
                  ))
                : rows.map(({ m, run }, i) => {
                    const key = `${m.from}-${m.at}-${i}`;
                    const own = currentUser != null && m.from === currentUser;
                    // Group a run of messages from one sender: name on the first
                    // only, tight spacing between.
                    const prev = rows[i - 1]?.m;
                    const prevSame = prev != null && grouped(prev, m);
                    // Spacing rides on the MessageScrollerItem (the flex child) so
                    // it survives the wrapper - the old `first:mt-0` broke once
                    // each message became the only child of its own item.
                    const spacing =
                      i === 0 ? "mt-0" : prevSame ? "mt-0.5" : "mt-2";

                    let body: ReactNode;
                    if (run) {
                      const summary = summariseNotices(run);
                      body = (
                        <NoticeLine
                          from={run[0].at}
                          to={run[run.length - 1].at}
                        >
                          {noticePart(summary.joined, "joined", t`joined`)}
                          {noticePart(
                            summary.rejoined,
                            "rejoined",
                            t`rejoined`,
                          )}
                          {noticePart(
                            summary.left,
                            "left",
                            t({ message: "left", context: "left the channel" }),
                          )}
                          {noticePart(
                            summary.passedThrough,
                            "passedThrough",
                            t`joined and left`,
                          )}
                        </NoticeLine>
                      );
                    } else if (isNotice(m.kind)) {
                      const mark = markFor?.(m.from) ?? null;
                      const color = teamColour(m.from);
                      const leaveReason = stripIrcFormatting(m.text);
                      // Left-aligned like every other line (issue #3188) rather
                      // than centred, which put a join/leave notice a long way
                      // from the messages around it in a wide chat.
                      body = (
                        <NoticeLine from={m.at} to={m.at}>
                          {m.kind === "system" ? (
                            m.text
                          ) : (
                            <>
                              <span
                                className={cn(
                                  "font-medium",
                                  !color && mark && NAME_MARK_CLASS[mark],
                                )}
                                style={color ? { color } : undefined}
                              >
                                {m.from}
                              </span>
                              {mark && (
                                <NameMarkIcon
                                  mark={mark}
                                  className="ml-1 inline size-3 align-text-bottom"
                                />
                              )}{" "}
                              {m.kind === "join"
                                ? t`joined`
                                : m.text
                                  ? t`left: ${leaveReason}`
                                  : t({
                                      message: "left",
                                      context: "left the channel",
                                    })}
                            </>
                          )}
                        </NoticeLine>
                      );
                    } else if (isAction(m.kind)) {
                      // IRC-style emote: `* alice waves`, full-width and italic,
                      // sender tinted. Reads the same whoever sent it (no
                      // own/other bubble). Bots keep their glyph + monospace here
                      // too (SPADS autohosts also emit `/me` lines).
                      const mark = markFor?.(m.from) ?? null;
                      const color = teamColour(m.from);
                      const bot = isBot?.(m.from) ?? false;
                      body = (
                        <div className="px-1 text-sm italic text-muted-foreground [overflow-wrap:anywhere]">
                          {"* "}
                          {/* Plain inline text, not a flex box: a flex box has
                              to be aligned as a box, and `align-middle` sits
                              its centre near the baseline rather than putting
                              the name on it, so the sender rode above the line
                              it was part of. The glyph is aligned on its own
                              instead, which leaves the name where the text is. */}
                          <span
                            className={cn(
                              "font-medium not-italic",
                              !color && mark && NAME_MARK_CLASS[mark],
                            )}
                            style={color ? { color } : undefined}
                          >
                            {bot && (
                              <Bot
                                className="mr-1 inline size-4 shrink-0 align-text-bottom"
                                aria-label={t`Bot`}
                              />
                            )}
                            {m.from}
                            {mark && (
                              <NameMarkIcon
                                mark={mark}
                                className="ml-1 inline align-text-bottom"
                              />
                            )}
                          </span>{" "}
                          <span className={cn(bot && "font-mono")}>
                            <FormattedText
                              text={m.text}
                              highlight={nameHighlightFor(bot)}
                              mentionable={mentionable}
                            />
                          </span>
                        </div>
                      );
                    } else {
                      const color = teamColour(m.from);
                      const mark = markFor?.(m.from) ?? null;
                      const bot = isBot?.(m.from) ?? false;
                      const highlighted = isHighlighted?.(m) ?? false;
                      // A message that is only a GIF link shows the GIF alone,
                      // with no bubble holding the link above it.
                      const bare = isBareAnimationLink(m.text);
                      body = (
                        <div
                          className={cn(
                            "flex flex-col",
                            own ? "items-end" : "items-start",
                          )}
                        >
                          {!own && !prevSame && (
                            <span
                              className={cn(
                                "mb-0.5 flex items-center gap-1 px-1 text-xs",
                                bot
                                  ? "font-semibold text-foreground"
                                  : "font-medium text-muted-foreground",
                                !color && mark && NAME_MARK_CLASS[mark],
                              )}
                              style={color ? { color } : undefined}
                            >
                              {bot && (
                                <Bot
                                  className="size-4 shrink-0"
                                  aria-label={t`Bot`}
                                />
                              )}
                              {m.from}
                              {mark && <NameMarkIcon mark={mark} />}
                            </span>
                          )}
                          {!bare && (
                            <div
                              className={cn(
                                BUBBLE_MAX_WIDTH,
                                // Holds the floated time when it wraps under the
                                // last line.
                                "flow-root",
                                own
                                  ? "rounded-2xl rounded-br-sm bg-primary px-3 py-1.5 text-sm text-primary-foreground"
                                  : "rounded-2xl rounded-bl-sm bg-muted px-3 py-1.5 text-sm",
                                // Bot output (SPADS command lists / stats tables)
                                // relies on monospace alignment, human chat reads
                                // better proportional. On the bubble rather than
                                // the text inside it, so the width cap counts
                                // columns of the font the lines are drawn in.
                                bot && "font-mono",
                                // Mention: accent ring so a flagged message stands
                                // out in the log.
                                highlighted && "ring-2 ring-amber-400/60",
                              )}
                              // Wash the non-own bubble with the sender's team colour
                              // (low alpha keeps the foreground text readable in both
                              // themes).
                              style={
                                !own && color
                                  ? { backgroundColor: `${color}26` }
                                  : undefined
                              }
                            >
                              <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                                <FormattedText
                                  text={m.text}
                                  highlight={nameHighlightFor(bot)}
                                  mentionable={mentionable}
                                />
                              </span>
                              {/* The time sits inside the bubble at the end of
                                the last line, and drops under it when the line
                                is full. Floated so the text wraps around it,
                                and not selectable so copying a message copies
                                the message alone. */}
                              {m.at > 0 && (
                                <span
                                  className={cn(
                                    "float-right mt-1 ml-3 select-none font-sans text-[10px] leading-4",
                                    own
                                      ? "text-primary-foreground/70"
                                      : "text-muted-foreground",
                                  )}
                                >
                                  {formatTime(m.at)}
                                </span>
                              )}
                            </div>
                          )}
                          <ChatLinkCards text={m.text} own={own} />
                          {bare && m.at > 0 && (
                            <span className="mt-0.5 select-none px-1 text-[10px] text-muted-foreground leading-4">
                              {formatTime(m.at)}
                            </span>
                          )}
                          {messageAction?.(m)}
                        </div>
                      );
                    }

                    return (
                      <MessageScrollerItem
                        key={key}
                        messageId={key}
                        className={spacing}
                      >
                        {dayChanged(prev, m) && (
                          <div className="flex items-center gap-3 py-2">
                            <span className="h-px flex-1 bg-border" />
                            <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                              {formatDay(m.at)}
                            </span>
                            <span className="h-px flex-1 bg-border" />
                          </div>
                        )}
                        {body}
                      </MessageScrollerItem>
                    );
                  })}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <MessageScrollerButton />
        </MessageScroller>
      </MessageScrollerProvider>

      <div className="px-4 py-3">
        {sendError && (
          <p className="pb-1 text-xs text-destructive">
            <Trans>Failed to send: {sendError}</Trans>
          </p>
        )}
        {/* The draft sits on its own row above the toolbar, so the buttons stay
            put on the last line as the composer grows rather than floating in
            the middle of the block. */}
        <div className="relative rounded-2xl border border-input bg-background px-3 py-1.5 focus-within:ring-2 focus-within:ring-ring">
          {menuOpen && (
            <div
              id={listId}
              role="listbox"
              aria-label={mention ? t`Mention a user` : t`Insert an emoji`}
              className="absolute bottom-full left-0 z-10 mb-2 max-h-48 w-64 overflow-y-auto rounded-md border border-border bg-popover py-1 shadow-md"
            >
              {options.map((option, i) => (
                <div
                  key={option.key}
                  id={`${listId}-${i}`}
                  role="option"
                  // The composer keeps focus (it owns the keyboard); -1 keeps
                  // options out of the tab order but still programmatically
                  // focusable, per the ARIA combobox pattern.
                  tabIndex={-1}
                  aria-selected={i === active}
                  // Insert on mousedown: clicking must not blur the composer
                  // first, or the caret (and so the token) is gone by click.
                  onMouseDown={(e) => {
                    e.preventDefault();
                    insertOption(option);
                  }}
                  onMouseEnter={() => setMenuIndex(i)}
                  className={cn(
                    "flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm",
                    i === active && "bg-accent text-accent-foreground",
                  )}
                >
                  {option.kind === "mention" ? (
                    <span className="truncate">{option.name}</span>
                  ) : (
                    <>
                      <span className="text-base leading-none">
                        {option.entry.unicode}
                      </span>
                      <span className="truncate text-muted-foreground">
                        :{option.entry.shortcodes[0]}:
                      </span>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
          <Textarea
            ref={inputElRef}
            rows={1}
            value={draft}
            onChange={(e) => {
              onDraftChange(
                e.target.value,
                e.target.selectionStart ?? e.target.value.length,
              );
            }}
            onSelect={(e) => {
              setCaret(e.currentTarget.selectionStart ?? draft.length);
            }}
            role="combobox"
            aria-expanded={menuOpen}
            aria-controls={menuOpen ? listId : undefined}
            aria-activedescendant={menuOpen ? `${listId}-${active}` : undefined}
            aria-autocomplete="list"
            onKeyDown={(e) => {
              if (menuOpen) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setMenuIndex((active + 1) % options.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setMenuIndex((active - 1 + options.length) % options.length);
                  return;
                }
                // Shift+Enter belongs to the composer even with the menu open:
                // the menu owns bare Enter, a new line is the other rule.
                if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
                  e.preventDefault();
                  insertOption(options[active]);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setDismissedAt(token?.start ?? null);
                  return;
                }
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
                return;
              }
              // Shift+Enter on a bullet line opens the next one with the same
              // marker. A list takes two lines to be a list, so without this the
              // second one is the user's job every time.
              if (e.key === "Enter" && e.shiftKey) {
                const el = e.currentTarget;
                const start = el.selectionStart ?? draft.length;
                const marker = listContinuation(draft, start);
                if (marker) {
                  e.preventDefault();
                  continueList(el, marker);
                }
                return;
              }
              if (
                e.key === "Tab" &&
                !e.shiftKey &&
                !e.ctrlKey &&
                !e.metaKey &&
                !e.altKey
              ) {
                // Only trap Tab when we actually complete something; otherwise let
                // it move focus normally.
                if (onTab(e.currentTarget)) e.preventDefault();
              }
            }}
            placeholder={t`Type your message...`}
            disabled={disabled}
            aria-label={t`Message`}
            // Height is driven by the auto-grow effect; the cap here is what it
            // grows to before the box scrolls instead. `resize-none` because a
            // drag handle would fight that effect.
            //
            // The box around this is the input, as far as the reader is
            // concerned - it draws the border, the focus ring and the
            // background, and the toolbar sits inside it. So the textarea has to
            // disappear into it. `dark:bg-transparent` rather than
            // `bg-transparent` alone because Textarea's own `dark:bg-input/30`
            // is variant-prefixed: an unprefixed utility never overrides it, and
            // tailwind-merge keeps both as non-conflicting.
            className="max-h-32 min-h-0 resize-none border-0 bg-transparent px-0 py-1 shadow-none focus-visible:ring-0 dark:bg-transparent placeholder:italic"
          />
          <div className="flex items-center gap-0.5">
            <EmojiPicker onPick={insertEmoji} disabled={disabled} />
            {FORMAT_BUTTONS.map(({ format, label, Icon }) => (
              <Button
                key={format}
                // The composer owns the keyboard and the selection the wrap
                // applies to; a real click would blur it away first.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyFormat(format)}
                disabled={disabled}
                variant="ghost"
                size="icon"
                aria-label={i18n._(label)}
                title={i18n._(label)}
                className="size-7 shrink-0 rounded-md text-muted-foreground"
              >
                <Icon className="size-4" />
              </Button>
            ))}
            <div className="flex-1" />
            <Button
              onClick={submit}
              disabled={disabled || draft.trim() === ""}
              size="icon"
              aria-label={t`Send`}
              title={t`Send`}
              className="size-8 shrink-0 rounded-full"
            >
              <ArrowUp className="size-4" />
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
