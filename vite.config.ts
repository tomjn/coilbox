import { fileURLToPath } from "node:url";
import { lingui } from "@lingui/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { licences } from "./scripts/licences/vitePlugin.mjs";

// lingui() turns the `t` and `Trans` macros into runtime calls, in .ts files
// as well as .tsx, and compiles a `.po` catalog when it is imported.
const linguiPlugin = () =>
  lingui({ macroTransform: true, failOnCompileError: true });

// scripts/tauri.mjs sets this when another dev run holds 1430.
const port = Number(process.env.COILBOX_DEV_PORT ?? 1430);

const licenceList = licences();

// https://v2.tauri.app/start/frontend/vite/
export default defineConfig({
  plugins: [react(), linguiPlugin(), tailwindcss(), licenceList.main],
  // Two dev servers from one checkout cannot share this folder. Vite refuses to
  // start the second, and either one may rewrite the other's bundled deps.
  cacheDir: port === 1430 ? "node_modules/.vite" : `node_modules/.vite-${port}`,
  // A production build bundles a worker with this list, not the one above.
  worker: { plugins: () => [linguiPlugin(), licenceList.worker] },
  clearScreen: false,
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    port,
    strictPort: true,
  },
  optimizeDeps: { entries: ["index.html"] },
  envPrefix: ["VITE_", "TAURI_"],
  build: {
    target:
      process.env.TAURI_ENV_PLATFORM === "windows" ? "chrome120" : "safari15",
  },
});
