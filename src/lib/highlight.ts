/**
 * Shiki with only the languages and themes coilbox shows (issue #7167).
 *
 * Importing `shiki` itself puts every language and theme it knows in the app,
 * each with a licence of its own to list. So nothing else imports it. A language
 * added here needs its grammar's notice in `licences/byHand.json`, and
 * `highlight.test.ts` fails without one.
 */
import {
  createBundledHighlighter,
  createSingletonShorthands,
  guessEmbeddedLanguages,
} from "shiki/core";
import { createOnigurumaEngine } from "shiki/engine/oniguruma";

export const LANGUAGES = {
  c: () => import("shiki/langs/c.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  glsl: () => import("shiki/langs/glsl.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  ini: () => import("shiki/langs/ini.mjs"),
  javascript: () => import("shiki/langs/javascript.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  lua: () => import("shiki/langs/lua.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  xml: () => import("shiki/langs/xml.mjs"),
  yaml: () => import("shiki/langs/yaml.mjs"),
};

export const THEMES = {
  "github-dark": () => import("shiki/themes/github-dark.mjs"),
  "github-light": () => import("shiki/themes/github-light.mjs"),
};

/** Other names a code block in a Markdown file can use for these. */
const ALIASES = {
  js: LANGUAGES.javascript,
  md: LANGUAGES.markdown,
  yml: LANGUAGES.yaml,
};

/** A language with colours, or `text` for none. */
export type CodeLanguage = keyof typeof LANGUAGES | "text";

export const { codeToHtml, codeToTokens } = createSingletonShorthands(
  createBundledHighlighter({
    langs: { ...LANGUAGES, ...ALIASES },
    themes: THEMES,
    engine: () => createOnigurumaEngine(import("shiki/wasm")),
  }),
  // Colours the code blocks inside a Markdown file.
  { guessEmbeddedLanguages },
);
