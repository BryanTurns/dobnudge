import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Writes sw.js into the finished build, with the hash of every file in it. */
export function offline() {
  let out;
  return {
    name: "offline",
    apply: "build",
    configResolved(config) {
      out = join(config.root, config.build.outDir);
    },
    closeBundle() {
      const files = readdirSync(out, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name !== "sw.js")
        .map((entry) => join(entry.parentPath, entry.name).slice(out.length + 1).replaceAll("\\", "/"))
        .sort()
        .map((path) => [path, "sha256-" + createHash("sha256").update(readFileSync(join(out, path))).digest("base64")]);
      const source = readFileSync(new URL("../src/offline/sw.js", import.meta.url), "utf8");
      const list = JSON.stringify(files);
      const version = createHash("sha256").update(source + list).digest("hex").slice(0, 12);
      writeFileSync(join(out, "sw.js"), source.replace("__FILES__", () => list).replace("__VERSION__", version));
    },
  };
}
