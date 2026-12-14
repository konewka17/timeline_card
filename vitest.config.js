import {defineConfig} from "vitest/config";
import rollupConfig from "./rollup.config.js";

export default defineConfig({
    // The bundle's resolver and constants for src/ha-frontend, ahead of Vite's own resolution of lit's subpaths.
    plugins: rollupConfig[0].plugins.slice(0, 2).map((plugin) => ({...plugin, enforce: "pre"})),
    test: {environment: "happy-dom", setupFiles: ["test/setup.js"]},
});
