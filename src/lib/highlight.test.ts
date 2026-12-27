import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { codeToHtml as fullCodeToHtml } from "shiki";
import { describe, expect, it } from "vitest";
import byHand from "../../licences/byHand.json";
import { type CodeLanguage, codeToHtml, LANGUAGES, THEMES } from "./highlight";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..");
const options = {
  themes: { light: "github-light", dark: "github-dark" },
  defaultColor: "light",
  // Shiki leaves the rest of a line plain after half a second, which a busy
  // computer needs for the first line of a language.
  tokenizeTimeLimit: 0,
} as const;

/** Enough of each language for its grammar to colour something. */
const SAMPLES: Record<Exclude<CodeLanguage, "text">, string> = {
  c: 'static-var speed;\nCreate()\n{\n\tspeed = 3; // "c"\n}',
  css: "a:hover { color: #fff; }",
  glsl: "uniform vec4 tint;\nvoid main() { gl_FragColor = tint; }",
  html: '<p class="a">x</p><script>let a = 1</script><style>a{top:0}</style>',
  ini: "[UNITINFO]\n; a comment\nname=tank",
  javascript: "const a = f(1); // y",
  json: '{ "a": [1, true, null] }',
  lua: 'local a = { b = 1 } -- c\nreturn "d"',
  markdown: "# A\n\n`b`\n\n```lua\nlocal a = 1\n```\n\n```js\nlet a\n```",
  xml: '<?xml version="1.0"?><a b="c">d</a>',
  yaml: "a: 1 # b\nc:\n  - d",
};

const colours = (html: string) =>
  new Set(html.match(/<span style="color:[^;"]+/g)).size;

describe("highlighting with the bundled languages", () => {
  it.each(Object.entries(SAMPLES))(
    "colours %s as the whole of shiki does",
    async (name, code) => {
      const lang = name as CodeLanguage;
      const html = await codeToHtml(code, { ...options, lang });
      expect(html).toBe(await fullCodeToHtml(code, { ...options, lang }));
      // Without this, plain text on both sides would pass.
      expect(colours(html)).toBeGreaterThan(1);
    },
  );

  it("shows any other file as plain text", async () => {
    const html = await codeToHtml("local a", { ...options, lang: "text" });
    expect(html).toContain("local a");
    expect(colours(html)).toBe(0);
  });

  it("is the only place that brings shiki in", () => {
    const others = readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .map((path) => path.replaceAll("\\", "/"))
      .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path))
      .filter((path) => path !== "lib/highlight.ts")
      .filter((path) =>
        /import\("shiki|^(import|export) (?!type ).*from "shiki/m.test(
          readFileSync(join(SRC, path), "utf8"),
        ),
      );
    expect(others).toEqual([]);
  });

  it("has a licence entry for each grammar and theme it bundles", async () => {
    const grammars = new Set<string>();
    for (const load of Object.values(LANGUAGES))
      for (const { name } of (await load()).default) grammars.add(name);
    const listed = (key: "grammars" | "themes") =>
      (byHand.code as { grammars?: string[]; themes?: string[] }[])
        .flatMap((entry) => entry[key] ?? [])
        .sort();
    expect(listed("grammars")).toEqual([...grammars].sort());
    expect(listed("themes")).toEqual(Object.keys(THEMES).sort());
  });
});
