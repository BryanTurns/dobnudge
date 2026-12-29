import { defineConfig } from "vite";

// Relative base, so the build works under a GitHub Pages sub-path.
export default defineConfig({
  base: "./",
  build: {
    rolldownOptions: { input: ["index.html", "camera.html", "sky.html"] },
  },
});
