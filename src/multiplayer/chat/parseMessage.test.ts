import { describe, expect, it } from "vitest";
import { type Inline, keepMentionsOf, parseMessage } from "./parseMessage";

/** Characters that show nothing, or change the direction of the text by them. */
const INVISIBLE = [
  ..."00ad 061c 200b 200e 200f 202a 202b 202c 202d 202e 2066 2067 2068 2069".split(
    " ",
  ),
];

describe("parseMessage", () => {
  it("returns a single text token for plain text", () => {
    expect(parseMessage("hello world")).toEqual([
      { type: "text", value: "hello world" },
    ]);
  });

  it("highlights only a leading command token", () => {
    expect(parseMessage("!start now")).toEqual([
      { type: "command", value: "!start" },
      { type: "text", value: " now" },
    ]);
  });

  it("does not treat a mid-text ! as a command", () => {
    expect(parseMessage("no way !nope")).toEqual([
      { type: "text", value: "no way !nope" },
    ]);
  });

  it("parses inline code and ignores markers inside it", () => {
    expect(parseMessage("run `!foo *bar*` please")).toEqual([
      { type: "text", value: "run " },
      { type: "code", value: "!foo *bar*" },
      { type: "text", value: " please" },
    ]);
  });

  it("leaves an unclosed backtick as literal text", () => {
    expect(parseMessage("a ` b")).toEqual([{ type: "text", value: "a ` b" }]);
  });

  it("keeps a plain multi-line message as one text token", () => {
    expect(parseMessage("one\ntwo\nthree")).toEqual([
      { type: "text", value: "one\ntwo\nthree" },
    ]);
  });

  it("parses a fenced block with a lang tag", () => {
    expect(parseMessage("```js\nlet a = 1;\n```")).toEqual([
      { type: "codeblock", value: "let a = 1;", lang: "js" },
    ]);
  });

  it("parses a fenced block without a lang tag", () => {
    expect(parseMessage("```\nplain\n```")).toEqual([
      { type: "codeblock", value: "plain" },
    ]);
  });

  it("keeps the text either side of a fence", () => {
    expect(parseMessage("try\n```\nfoo\n```\nthen go")).toEqual([
      { type: "text", value: "try\n" },
      { type: "codeblock", value: "foo" },
      { type: "text", value: "\nthen go" },
    ]);
  });

  it("keeps a fence's own markers out of the block, formatting included", () => {
    expect(parseMessage("```\n*not bold* `not code`\n```")).toEqual([
      { type: "codeblock", value: "*not bold* `not code`" },
    ]);
  });

  it("does not let a fence swallow the prose between two of them", () => {
    expect(parseMessage("```\na\n```mid```\nb\n```")).toEqual([
      { type: "codeblock", value: "a" },
      { type: "text", value: "mid" },
      { type: "codeblock", value: "b" },
    ]);
  });

  it("leaves an unterminated fence as literal text", () => {
    expect(parseMessage("```js\nlet a = 1;")).toEqual([
      { type: "text", value: "```js\nlet a = 1;" },
    ]);
  });

  it("reads the shortest and oddest fences", () => {
    expect(parseMessage("```x```")).toEqual([
      { type: "codeblock", value: "", lang: "x" },
    ]);
    expect(parseMessage("``````")).toEqual([{ type: "codeblock", value: "" }]);
    expect(parseMessage("````x```")).toEqual([
      { type: "codeblock", value: "`x" },
    ]);
    expect(parseMessage("```a b```c```")).toEqual([
      { type: "codeblock", value: " b", lang: "a" },
      { type: "text", value: "c```" },
    ]);
  });

  it("parses inline code alongside a fence", () => {
    expect(parseMessage("run `x` in\n```\ny\n```")).toEqual([
      { type: "text", value: "run " },
      { type: "code", value: "x" },
      { type: "text", value: " in\n" },
      { type: "codeblock", value: "y" },
    ]);
  });

  it("parses a fence after a leading command", () => {
    expect(parseMessage("!help\n```\nx\n```")).toEqual([
      { type: "command", value: "!help" },
      { type: "text", value: "\n" },
      { type: "codeblock", value: "x" },
    ]);
  });

  it("auto-links a bare URL", () => {
    expect(parseMessage("see https://example.com yo")).toEqual([
      { type: "text", value: "see " },
      { type: "url", value: "https://example.com" },
      { type: "text", value: " yo" },
    ]);
  });

  it("trims trailing sentence punctuation off a URL", () => {
    expect(parseMessage("go https://example.com.")).toEqual([
      { type: "text", value: "go " },
      { type: "url", value: "https://example.com" },
      { type: "text", value: "." },
    ]);
  });

  it("parses bold and both italic markers, stripping the markers", () => {
    expect(parseMessage("a **b** c *d* e _f_")).toEqual([
      { type: "text", value: "a " },
      { type: "bold", children: [{ type: "text", value: "b" }] },
      { type: "text", value: " c " },
      { type: "italic", children: [{ type: "text", value: "d" }] },
      { type: "text", value: " e " },
      { type: "italic", children: [{ type: "text", value: "f" }] },
    ]);
  });

  it("nests italic inside bold", () => {
    expect(parseMessage("**_x_**")).toEqual([
      {
        type: "bold",
        children: [
          { type: "italic", children: [{ type: "text", value: "x" }] },
        ],
      },
    ]);
  });

  it("leaves a lone asterisk as literal text", () => {
    expect(parseMessage("2 * 3")).toEqual([{ type: "text", value: "2 * 3" }]);
  });

  it("wraps a leading > line in a quote token", () => {
    expect(parseMessage("> hello")).toEqual([
      { type: "quote", children: [{ type: "text", value: "hello" }] },
    ]);
  });

  it("keeps inline formatting inside a quote", () => {
    expect(parseMessage("> a **b**")).toEqual([
      {
        type: "quote",
        children: [
          { type: "text", value: "a " },
          { type: "bold", children: [{ type: "text", value: "b" }] },
        ],
      },
    ]);
  });

  it("does not treat a mid-line > as a quote", () => {
    expect(parseMessage("2 > 1")).toEqual([{ type: "text", value: "2 > 1" }]);
  });

  it("groups consecutive quote lines into one quote token", () => {
    expect(parseMessage("> one\n> two")).toEqual([
      {
        type: "quote",
        children: [{ type: "text", value: "one\ntwo" }],
      },
    ]);
  });

  it("tokenizes a leading @mention", () => {
    expect(parseMessage("@bob hi")).toEqual([
      { type: "mention", value: "bob" },
      { type: "text", value: " hi" },
    ]);
  });

  it("tokenizes an @mention after text", () => {
    expect(parseMessage("hey @bob")).toEqual([
      { type: "text", value: "hey " },
      { type: "mention", value: "bob" },
    ]);
  });

  it("keeps clan-tag characters in a mention", () => {
    expect(parseMessage("@[ABC]bob go")).toEqual([
      { type: "mention", value: "[ABC]bob" },
      { type: "text", value: " go" },
    ]);
  });

  it("does not treat an email local part as a mention", () => {
    expect(parseMessage("mail a@b.com")).toEqual([
      { type: "text", value: "mail a@b.com" },
    ]);
  });

  it("parses a mention inside bold", () => {
    expect(parseMessage("**@bob**")).toEqual([
      { type: "bold", children: [{ type: "mention", value: "bob" }] },
    ]);
  });

  it("tokenizes ~~strikethrough~~", () => {
    expect(parseMessage("~~gone~~")).toEqual([
      { type: "strike", children: [{ type: "text", value: "gone" }] },
    ]);
  });

  it("tokenizes Slack's single-tilde strikethrough", () => {
    expect(parseMessage("~gone~")).toEqual([
      { type: "strike", children: [{ type: "text", value: "gone" }] },
    ]);
  });

  it("parses bold inside strikethrough", () => {
    expect(parseMessage("~~a **b**~~")).toEqual([
      {
        type: "strike",
        children: [
          { type: "text", value: "a " },
          { type: "bold", children: [{ type: "text", value: "b" }] },
        ],
      },
    ]);
  });

  it("leaves a lone tilde as text", () => {
    expect(parseMessage("~/coilbox")).toEqual([
      { type: "text", value: "~/coilbox" },
    ]);
  });

  it("tokenizes __x__ as bold", () => {
    expect(parseMessage("__loud__")).toEqual([
      { type: "bold", children: [{ type: "text", value: "loud" }] },
    ]);
  });

  it("tokenizes ***x*** as bold and italic at once", () => {
    expect(parseMessage("***loud***")).toEqual([
      {
        type: "bold",
        children: [
          { type: "italic", children: [{ type: "text", value: "loud" }] },
        ],
      },
    ]);
  });

  it("tokenizes ___x___ as bold and italic at once", () => {
    expect(parseMessage("___loud___")).toEqual([
      {
        type: "bold",
        children: [
          { type: "italic", children: [{ type: "text", value: "loud" }] },
        ],
      },
    ]);
  });

  it("reads * and _ as the same three strengths", () => {
    expect(parseMessage("_i_ __b__ ___both___")).toEqual(
      parseMessage("*i* **b** ***both***"),
    );
  });

  it("keeps bold and italic apart from bold-italic", () => {
    expect(parseMessage("**b** *i*")).toEqual([
      { type: "bold", children: [{ type: "text", value: "b" }] },
      { type: "text", value: " " },
      { type: "italic", children: [{ type: "text", value: "i" }] },
    ]);
  });
});

describe("parseMessage names with underscores", () => {
  const text = (value: string) => ({ type: "text", value });

  it.each([
    "Delta_Siege_Dry",
    "snake_case_name",
    "clan__name__x",
    "a___b___c",
    "карта_имя_два",
    "מפה_שם_שני",
    "see Delta_Siege_Dry and Other_Map_v2 now",
  ])("leaves underscores inside a word alone in %s", (s) => {
    expect(parseMessage(s)).toEqual([text(s)]);
  });

  it.each(["my_nick_x", "_bob_", "__bob__", "[ABC]my_nick_x"])(
    "@%s is one mention",
    (name) => {
      expect(parseMessage(`hi @${name}`)).toEqual([
        text("hi "),
        { type: "mention", value: name },
      ]);
    },
  );

  it("keeps the name in a command", () => {
    expect(parseMessage("!map Delta_Siege_Dry")).toEqual([
      { type: "command", value: "!map" },
      text(" Delta_Siege_Dry"),
    ]);
  });

  it("still formats whole words, and stars and tildes anywhere", () => {
    expect(parseMessage("(_f_), a*b*c a~b~c")).toEqual([
      text("("),
      { type: "italic", children: [text("f")] },
      text("), a"),
      { type: "italic", children: [text("b")] },
      text("c a"),
      { type: "strike", children: [text("b")] },
      text("c"),
    ]);
  });

  it.each(["my_map ", "a__b ", "foo_ ", "_foo my_map "])(
    "keeps the end of an address after %s",
    (before) => {
      expect(parseMessage(`${before}https://a.com/x_`)).toEqual([
        text(before),
        { type: "url", value: "https://a.com/x_" },
      ]);
    },
  );
});

describe("parseMessage links", () => {
  const text = (value: string) => ({ type: "text", value });
  const url = (value: string) => ({ type: "url", value });

  it.each([
    ["**", "bold"],
    ["__", "bold"],
    ["*", "italic"],
    ["_", "italic"],
    ["~~", "strike"],
    ["~", "strike"],
  ])("formats a link wrapped in %s and keeps its address", (marker, type) => {
    expect(parseMessage(`${marker}https://a.com/x${marker}`)).toEqual([
      { type, children: [url("https://a.com/x")] },
    ]);
  });

  it("keeps the address through nested markers and punctuation", () => {
    expect(parseMessage("(**_https://a.com/x_**).")).toEqual([
      text("("),
      {
        type: "bold",
        children: [{ type: "italic", children: [url("https://a.com/x")] }],
      },
      text(")."),
    ]);
  });

  it("formats a run of text with links inside it", () => {
    expect(
      parseMessage("**see https://a.com/x and https://b.com/y now**"),
    ).toEqual([
      {
        type: "bold",
        children: [
          text("see "),
          url("https://a.com/x"),
          text(" and "),
          url("https://b.com/y"),
          text(" now"),
        ],
      },
    ]);
  });

  it("keeps markers that belong to the address", () => {
    for (const link of [
      "https://a.com/b_c_d",
      "https://a.com/b_c_",
      "https://a.com/*x*",
      "https://a.com/~bob~",
    ]) {
      expect(parseMessage(link)).toEqual([url(link)]);
    }
    expect(parseMessage("_https://a.com/b_c_d_")).toEqual([
      { type: "italic", children: [url("https://a.com/b_c_d")] },
    ]);
    // The pair before the link is already closed, so nothing is left to close.
    expect(parseMessage("*a* https://a.com/x*")).toEqual([
      { type: "italic", children: [text("a")] },
      text(" "),
      url("https://a.com/x*"),
    ]);
  });

  it("keeps a closing bracket that is balanced inside the URL", () => {
    const wiki = "https://en.wikipedia.org/wiki/Spring_(game)";
    expect(parseMessage(wiki)).toEqual([url(wiki)]);
    expect(parseMessage(`(${wiki})`)).toEqual([
      text("("),
      url(wiki),
      text(")"),
    ]);
    expect(parseMessage("https://a.b/c[1]")).toEqual([url("https://a.b/c[1]")]);
  });

  it("drops a bracket that closes the text around the URL", () => {
    expect(parseMessage("(see https://a.b/c)")).toEqual([
      text("(see "),
      url("https://a.b/c"),
      text(")"),
    ]);
  });

  it("links nothing but http, https and coilbox addresses", () => {
    for (const s of [
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,<b>x</b>",
      "<a href=x>y</a>",
    ]) {
      expect(parseMessage(s)).toEqual([text(s)]);
    }
  });

  it.each(INVISIBLE)("ends a link before U+%s", (hex) => {
    const mark = String.fromCodePoint(Number.parseInt(hex, 16));
    expect(parseMessage(`**https://a.com/x${mark}yz** ok`)).toEqual([
      {
        type: "bold",
        children: [url("https://a.com/x"), text(`${mark}yz`)],
      },
      text(" ok"),
    ]);
  });

  it("reads right to left text around a link", () => {
    expect(parseMessage("**ראה https://a.com/x עכשיו**")).toEqual([
      {
        type: "bold",
        children: [text("ראה "), url("https://a.com/x"), text(" עכשיו")],
      },
    ]);
  });

  it("reads a very long message without losing any of it", () => {
    const flat = (nodes: Inline[]): string =>
      nodes
        .map((n) =>
          "children" in n ? flat(n.children) : "value" in n ? n.value : "",
        )
        .join("");
    const n = 20_000;
    for (const long of [
      `https://a.com/${")".repeat(n)}x`,
      `https://a.com/${"(".repeat(n)}${")".repeat(n)}`,
      `https://a.com/${".".repeat(n)}x`,
      "https://a.com/x ".repeat(n),
      "x".repeat(n * 10),
    ]) {
      expect(flat(parseMessage(long))).toBe(long);
    }
  });
});

describe("parseMessage lists", () => {
  const item = (value: string) => [{ type: "text", value }];

  it("groups consecutive bullet lines into one list", () => {
    expect(parseMessage("- first\n- second")).toEqual([
      { type: "list", items: [item("first"), item("second")] },
    ]);
  });

  it("takes + and * as bullets too", () => {
    expect(parseMessage("+ first\n+ second")).toEqual([
      { type: "list", items: [item("first"), item("second")] },
    ]);
    expect(parseMessage("* first\n* second")).toEqual([
      { type: "list", items: [item("first"), item("second")] },
    ]);
  });

  it("reads a run of mixed markers as one list", () => {
    expect(parseMessage("- first\n+ second\n* third")).toEqual([
      { type: "list", items: [item("first"), item("second"), item("third")] },
    ]);
  });

  it("does not mistake italic for a bullet", () => {
    // The space after the marker is what keeps `*` usable as a bullet at all.
    expect(parseMessage("*first*\n*second*")).toEqual([
      { type: "italic", children: [{ type: "text", value: "first" }] },
      { type: "text", value: "\n" },
      { type: "italic", children: [{ type: "text", value: "second" }] },
    ]);
  });

  it("takes an indented bullet", () => {
    expect(parseMessage(" - first\n   - second")).toEqual([
      { type: "list", items: [item("first"), item("second")] },
    ]);
  });

  it("leaves a lone bullet line as text", () => {
    // People start a line with a dash all the time; one is not a list.
    expect(parseMessage("- yeah, that")).toEqual([
      { type: "text", value: "- yeah, that" },
    ]);
  });

  it("leaves separated bullet lines as text", () => {
    expect(parseMessage("- one\nnope\n- two")).toEqual([
      { type: "text", value: "- one\nnope\n- two" },
    ]);
  });

  it("does not treat a mid-line dash as a bullet", () => {
    expect(parseMessage("a - b\nc - d")).toEqual([
      { type: "text", value: "a - b\nc - d" },
    ]);
  });

  it("needs a space after the dash", () => {
    expect(parseMessage("-1\n-2")).toEqual([{ type: "text", value: "-1\n-2" }]);
  });

  it("parses inline formatting inside an item", () => {
    expect(parseMessage("- **a**\n- @bob")).toEqual([
      {
        type: "list",
        items: [
          [{ type: "bold", children: [{ type: "text", value: "a" }] }],
          [{ type: "mention", value: "bob" }],
        ],
      },
    ]);
  });

  it("keeps the text around a list", () => {
    expect(parseMessage("todo:\n- one\n- two\ndone")).toEqual([
      { type: "text", value: "todo:" },
      { type: "list", items: [item("one"), item("two")] },
      { type: "text", value: "done" },
    ]);
  });

  it("reads a quoted dash as a quote, not a list", () => {
    expect(parseMessage("> - one\n> - two")).toEqual([
      { type: "quote", children: [{ type: "text", value: "- one\n- two" }] },
    ]);
  });

  it("separates a list from an adjacent quote", () => {
    expect(parseMessage("> said\n- one\n- two")).toEqual([
      { type: "quote", children: [{ type: "text", value: "said" }] },
      { type: "list", items: [item("one"), item("two")] },
    ]);
  });
});

describe("keepMentionsOf", () => {
  it("keeps a mention of somebody in the room, whatever its case", () => {
    expect(keepMentionsOf(parseMessage("hi @BOB"), ["bob"])).toEqual([
      { type: "text", value: "hi " },
      { type: "mention", value: "BOB" },
    ]);
  });

  it("does not take part of a longer name for a mention", () => {
    expect(keepMentionsOf(parseMessage("@bobby @bob_ @bob"), ["bob"])).toEqual([
      { type: "text", value: "@bobby" },
      { type: "text", value: " " },
      { type: "text", value: "@bob_" },
      { type: "text", value: " " },
      { type: "mention", value: "bob" },
    ]);
  });

  it("turns a mention of nobody here back into plain text", () => {
    expect(keepMentionsOf(parseMessage("hi @someone"), ["bob"])).toEqual([
      { type: "text", value: "hi " },
      { type: "text", value: "@someone" },
    ]);
  });

  it("looks inside emphasis and lists", () => {
    expect(keepMentionsOf(parseMessage("**@someone**"), [])).toEqual([
      { type: "bold", children: [{ type: "text", value: "@someone" }] },
    ]);
    const [list] = keepMentionsOf(parseMessage("- @someone\n- @bob"), ["bob"]);
    expect(list).toEqual({
      type: "list",
      items: [
        [{ type: "text", value: "@someone" }],
        [{ type: "mention", value: "bob" }],
      ],
    });
  });
});

describe("parseMessage IRC codes", () => {
  const text = (value: string) => ({ type: "text", value });

  it("wraps coloured text in a colour token", () => {
    expect(parseMessage("a \x034,1red\x0f b")).toEqual([
      text("a "),
      { type: "colour", fg: 4, bg: 1, children: [text("red")] },
      text(" b"),
    ]);
  });

  it("formats inside a coloured run", () => {
    expect(parseMessage("\x033**go**")).toEqual([
      {
        type: "colour",
        fg: 3,
        children: [{ type: "bold", children: [text("go")] }],
      },
    ]);
  });

  it("ends a link at a colour code", () => {
    expect(parseMessage("\x0312https://example.com\x0f!")).toEqual([
      {
        type: "colour",
        fg: 12,
        children: [{ type: "url", value: "https://example.com" }],
      },
      text("!"),
    ]);
  });

  it("drops codes it does not render without splitting the text", () => {
    expect(parseMessage("\x02**a\x1d b\x1f**\x16")).toEqual([
      { type: "bold", children: [text("a b")] },
    ]);
  });

  it("does not read a > after a colour change as a quote", () => {
    expect(parseMessage("\x034red\x03 > x")).toEqual([
      { type: "colour", fg: 4, children: [text("red")] },
      text(" > x"),
    ]);
  });

  it("still reads a quote on the line after a coloured one", () => {
    expect(parseMessage("\x034red\n\x03> x")).toEqual([
      { type: "colour", fg: 4, children: [text("red\n")] },
      { type: "quote", children: [text("x")] },
    ]);
  });

  it("finds a command behind a colour code", () => {
    expect(parseMessage("\x034!start")).toEqual([
      {
        type: "colour",
        fg: 4,
        children: [{ type: "command", value: "!start" }],
      },
    ]);
  });

  it("checks mentions inside a colour", () => {
    expect(keepMentionsOf(parseMessage("\x034@nobody"), [])).toEqual([
      { type: "colour", fg: 4, children: [text("@nobody")] },
    ]);
  });
});
