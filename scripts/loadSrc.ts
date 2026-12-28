/**
 * Load a module of the app from a script that runs under plain `bun`.
 *
 * Most of `src` reaches lingui's translation macros, and those only work once
 * the lingui plugin has turned them into code. Vite and vitest have the plugin
 * and bun does not, so a plain import stops with "Cannot find package
 * 'babel-plugin-macros'". This loads the module through vite, with the plugin
 * and the `@` alias that the tests use.
 */

import { fileURLToPath } from "node:url";
import { i18n } from "@lingui/core";
import { runnerImport } from "vite";
import config from "../vitest.config";

// Lingui throws on a translated string before a language is active.
i18n.loadAndActivate({ locale: "en", messages: {} });

/** @param path the module, from the repo root, such as `src/scenario/model.ts` */
export async function loadSrc<T>(path: string): Promise<T> {
  const { module } = await runnerImport<T>(
    fileURLToPath(new URL(`../${path}`, import.meta.url)),
    { plugins: config.plugins, resolve: config.resolve },
  );
  return module;
}
