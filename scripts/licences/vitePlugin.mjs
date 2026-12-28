/**
 * Puts `licences.json`, which the "Open source licences" page reads, in the app.
 *
 * Vite's own `build.license` names the npm packages in the main bundle only. It
 * leaves out what a web worker bundles and what a stylesheet imports, so this
 * looks at the modules itself, and `licences/byHand.json` names the styles.
 */
import { join } from "node:path";
import { list, npmDependencies, REPO, readByHand } from "./collect.mjs";

const FILE = "licences.json";

/** The folder of the installed package a module is in, if it is in one. */
export function packageDir(id) {
  const path = id.split("?")[0].replaceAll("\\", "/");
  const at = path.lastIndexOf("/node_modules/");
  if (path.startsWith("\0") || at < 0) return undefined;
  const [scope, name] = path.slice(at + "/node_modules/".length).split("/");
  const folder = scope.startsWith("@") ? `${scope}/${name}` : scope;
  return `${path.slice(0, at)}/node_modules/${folder}`;
}

/** The plugin, and the one that `worker.plugins` needs beside it. */
export function licences() {
  const dirs = new Set();
  const note = (bundle) => {
    for (const chunk of Object.values(bundle)) {
      if (chunk.type !== "chunk") continue;
      for (const id of chunk.moduleIds) {
        const dir = packageDir(id);
        if (dir) dirs.add(dir);
      }
    }
  };
  return {
    worker: {
      name: "coilbox:licences-in-workers",
      generateBundle: (_, bundle) => note(bundle),
    },
    main: {
      name: "coilbox:licences",
      generateBundle(_, bundle) {
        note(bundle);
        for (const name of readByHand().styles)
          dirs.add(join(REPO, "node_modules", name));
        this.emitFile({
          type: "asset",
          fileName: FILE,
          source: JSON.stringify(list([...dirs])),
        });
      },
      // Nothing is bundled in development, so the page lists every package that
      // could be. The list is made when the page first asks for it.
      configureServer(server) {
        let json;
        server.middlewares.use(`/${FILE}`, (_, response) => {
          try {
            json ??= JSON.stringify(list(npmDependencies()));
            response.setHeader("Content-Type", "application/json");
            response.end(json);
          } catch (error) {
            server.config.logger.error(error.message);
            response.statusCode = 500;
            response.end();
          }
        });
      },
    },
  };
}
