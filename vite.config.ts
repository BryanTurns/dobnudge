import { defineConfig } from "vite";
import { offline } from "./scripts/offline-plugin.mjs";

// Relative base, so the build works under a GitHub Pages sub-path.
export default defineConfig({
  base: "./",
  build: {
    rolldownOptions: { input: ["index.html", "camera.html", "sky.html", "live.html"] },
  },
  plugins: [offline()],
});
