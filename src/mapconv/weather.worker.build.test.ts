import { fileURLToPath } from "node:url";
import { build } from "vite";
import { expect, test } from "vitest";

/**
 * As `landJob.worker.build.test.ts` does for the land worker: only a production build shows
 * whether a worker's Lingui macros are compiled. These workers read the symmetry of the map,
 * whose modules reach some.
 */
test("the production weather, decks and feature workers have their Lingui macros compiled", async () => {
  const result = await build({
    root: fileURLToPath(new URL("../..", import.meta.url)),
    configFile: "vite.config.ts",
    logLevel: "silent",
    build: {
      write: false,
      rollupOptions: { input: "src/mapconv/playabilityJobs.ts" },
    },
  });
  if (!("output" in result)) throw new Error("expected one bundle");
  for (const name of [
    "weather.worker",
    "decks.worker",
    "featureRules.worker",
  ]) {
    const worker = result.output.find((file) => file.fileName.includes(name));
    if (!worker) throw new Error(`the build emitted no ${name}`);
    const code = worker.type === "asset" ? String(worker.source) : worker.code;
    expect(code).not.toContain("outside the context of compilation");
  }
});
