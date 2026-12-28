import { useTheme } from "@picoframe/frame";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { ReactNode } from "react";
import { dispatchDeepLink } from "../../deeplink/bus";
import { ircColourStyle, stripIrcFormatting } from "./ircFormatting";
import { jumbojiCount } from "./jumboji";
import { splitOnNames } from "./nameHighlight";
import { type Inline, keepMentionsOf, parseMessage } from "./parseMessage";

/** Highlighting for player names inside a message's plain text (issue
 * #3189), e.g. an autohost line naming the players it's talking about.
 * `colorFor` returns the readable colour to draw a matched name in
 * (already contrast-adjusted per #3197), or undefined to leave it plain. */
export interface NameHighlight {
  names: string[];
  colorFor: (name: string) => string | undefined;
}

/**
 * Render a chat message string with inline formatting: leading autohost command,
 * inline code, bold, italic, and auto-linked URLs. Output is React nodes only -
 * no HTML injection. The command chip inherits its text colour (rather than
 * forcing an accent) so it stays legible on both the muted and primary bubbles.
 */
export function FormattedText({
  text,
  highlight,
  mentionable,
}: {
  text: string;
  /** Player names to pick out of plain text, e.g. an autohost's own
   * messages. Omit where there is nothing to highlight. */
  highlight?: NameHighlight;
  /** Who is in the conversation. An `@name` for anybody else stays plain
   * text. Omit where there is no member list, and every `@word` is a chip. */
  mentionable?: string[];
}) {
  // Jumboji: a message that is only a handful of emoji renders enlarged, the
  // way Slack/Discord do. Above the small cap it falls back to normal rendering.
  const words = stripIrcFormatting(text);
  const jumbo = jumbojiCount(words);
  if (jumbo >= 1 && jumbo <= 3) {
    return <span className="text-5xl leading-none">{words.trim()}</span>;
  }
  const nodes = parseMessage(text);
  return (
    <>
      {render(
        mentionable ? keepMentionsOf(nodes, mentionable) : nodes,
        highlight,
      )}
    </>
  );
}

/** A list item. Split out so the key is built where the rest of them are, rather
 * than from an index at the JSX. */
function renderItem(
  item: Inline[],
  key: string,
  highlight: NameHighlight | undefined,
): ReactNode {
  return <li key={key}>{render(item, highlight)}</li>;
}

function render(
  nodes: Inline[],
  highlight: NameHighlight | undefined,
): ReactNode[] {
  // Tokens are derived fresh from the text and never reorder, so a per-node
  // type+position key is stable for React's reconciliation.
  return nodes.map((n, i) => renderNode(n, `${i}-${n.type}`, highlight));
}

/** Render a "text" node's raw value, picking out any player name in
 * `highlight` the same way a sender's own name is drawn elsewhere in chat. */
function renderPlainText(
  value: string,
  key: string,
  highlight: NameHighlight | undefined,
): ReactNode {
  if (!highlight || highlight.names.length === 0) {
    return <span key={key}>{value}</span>;
  }
  const segments = splitOnNames(value, highlight.names);
  return (
    <span key={key}>
      {segments.map((s, i) => {
        const segKey = `${i}-${s.text}`;
        const color = s.name ? highlight.colorFor(s.name) : undefined;
        return color ? (
          <span key={segKey} className="font-medium" style={{ color }}>
            {s.text}
          </span>
        ) : (
          <span key={segKey}>{s.text}</span>
        );
      })}
    </span>
  );
}

/** A run in an IRC colour. With no background of its own it sits on the page's,
 * which is what its colour is adjusted to read on. */
function IrcColour({
  fg,
  bg,
  children,
}: {
  fg?: number;
  bg?: number;
  children: ReactNode;
}) {
  const { resolved: theme } = useTheme();
  return (
    <span
      className={
        bg === undefined ? "rounded bg-background px-0.5" : "rounded px-0.5"
      }
      style={ircColourStyle(fg, bg, theme)}
    >
      {children}
    </span>
  );
}

function renderNode(
  n: Inline,
  key: string,
  highlight: NameHighlight | undefined,
): ReactNode {
  switch (n.type) {
    case "text":
      return renderPlainText(n.value, key, highlight);
    case "colour":
      return (
        <IrcColour key={key} fg={n.fg} bg={n.bg}>
          {render(n.children, highlight)}
        </IrcColour>
      );
    case "code":
      return (
        <code key={key} className="rounded bg-foreground/10 px-1 font-mono">
          {n.value}
        </code>
      );
    case "codeblock":
      // `pre` for the block's own whitespace and horizontal scrolling: the
      // bubble wraps prose at any character, which would mangle indented code.
      // The `language-` class is the usual convention and is what a highlighter
      // would key off later.
      return (
        <pre
          key={key}
          className="my-1 overflow-x-auto rounded bg-foreground/10 p-2 font-mono text-xs"
        >
          <code className={n.lang ? `language-${n.lang}` : undefined}>
            {n.value}
          </code>
        </pre>
      );
    case "command":
      return (
        <span key={key} className="rounded bg-current/20 px-1 font-medium">
          {n.value}
        </span>
      );
    case "url": {
      // A coilbox:// deep link routes through the in-app confirm-before-act
      // handler (issue #388), everything else opens in the browser.
      const isDeepLink = n.value.startsWith("coilbox://");
      return (
        <a
          key={key}
          href={n.value}
          className="underline"
          onClick={(e) => {
            e.preventDefault();
            if (isDeepLink) dispatchDeepLink(n.value);
            else openUrl(n.value).catch(() => {});
          }}
        >
          <bdi dir="ltr">{n.value}</bdi>
        </a>
      );
    }
    case "bold":
      return (
        <strong key={key} className="font-semibold">
          {render(n.children, highlight)}
        </strong>
      );
    case "italic":
      return (
        <em key={key} className="italic">
          {render(n.children, highlight)}
        </em>
      );
    case "strike":
      return (
        <s key={key} className="line-through">
          {render(n.children, highlight)}
        </s>
      );
    case "list":
      // `list-inside` so a wrapped item's second line doesn't hang under its
      // own marker, which the bubble's narrow column makes common.
      return (
        <ul key={key} className="my-0.5 list-inside list-disc">
          {n.items.map((item, i) => renderItem(item, `${key}-${i}`, highlight))}
        </ul>
      );
    case "quote":
      // Inherit the bubble's text colour (own bubbles use a dark foreground),
      // opacity dims the whole quote so it reads as secondary on either bubble.
      return (
        <blockquote
          key={key}
          className="my-0.5 border-l-2 border-current pl-2 opacity-70"
        >
          {render(n.children, highlight)}
        </blockquote>
      );
    case "mention":
      // Mirror the command chip. The tint is the bubble's own text colour, so
      // it shows on the primary bubble, where a primary tint did not.
      return (
        <span key={key} className="rounded bg-current/20 px-0.5 font-semibold">
          @{n.value}
        </span>
      );
  }
}
