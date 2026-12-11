/**
 * Generates apps/web/src/routeTree.gen.ts from the file routes in apps/web/src/routes with the
 * official TanStack Router generator (the Vite plugin runs the same generator in dev and build).
 */
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const webRoot = join(dirname(fileURLToPath(import.meta.url)), "../apps/web");
const require = createRequire(join(webRoot, "package.json"));
const { Generator, getConfig } = await import(pathToFileURL(require.resolve("@tanstack/router-generator")).href);

const config = getConfig(
  {
    target: "react",
    routesDirectory: join(webRoot, "src/routes"),
    generatedRouteTree: join(webRoot, "src/routeTree.gen.ts"),
    quoteStyle: "double",
    semicolons: true,
  },
  webRoot,
);
await new Generator({ config, root: webRoot }).run();
console.log("wrote", config.generatedRouteTree);
