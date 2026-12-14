import {defineConfig} from "vitest/config";
import {haFrontendPlugins} from "./rollup.config.js";

export default defineConfig({
    // The bundle's resolver and constants for src/ha-frontend, ahead of Vite's own resolution of lit's subpaths.
    plugins: haFrontendPlugins.map((plugin) => ({...plugin, enforce: "pre"})),
    test: {environment: "happy-dom", setupFiles: ["test/setup.js"]},
});
