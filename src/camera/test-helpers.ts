import type { Pixel } from "../types";
import { detectStars } from "./detect";
import { luminanceFrame } from "./luminance";
import { RunAnalyzer, type RunAnalysis } from "./run";
import { assumedOptics, NO_MOTION, type Motion } from "./stack";
import { random, render, scatter, type Scene } from "./synthetic";

export const width = 640;
export const height = 400;
export const optics = assumedOptics(width, height);

export const starfield = (count: number, seed: number, faintest: number, brightest: number) => {
  const next = random(seed + 1);
  return scatter(count, width, height, seed).map((p) => ({ ...p, peak: faintest * (brightest / faintest) ** next() }));
};

export const detect = (scene: Scene, seed = 1) => detectStars(luminanceFrame(render(scene, seed), scene.width, scene.height));

export const matched = (found: readonly Pixel[], truth: readonly Pixel[], radius = 1.5) => ({
  real: truth.filter((t) => found.some((f) => Math.hypot(f.x - t.x, f.y - t.y) < radius)).length,
  false: found.filter((f) => !truth.some((t) => Math.hypot(f.x - t.x, f.y - t.y) < radius)).length,
});

/** Pixels per block at the image center, plus a slow roll, like the real sky. */
export const drift = (block: number, px = 0.5): Motion => ({
  x: (-0.4 * px * block) / optics.focalPx,
  y: (0.9 * px * block) / optics.focalPx,
  z: 0.0001 * block * px,
});

export function run(scene: Scene, blocks: number, motion: (block: number) => Motion = () => NO_MOTION, perBlock = 3): RunAnalysis {
  const analyzer = new RunAnalyzer({ width: scene.width, height: scene.height, targetBlocks: blocks, blockMs: 1000 });
  for (let b = 0; b < blocks; b++) {
    for (let k = 0; k < perBlock; k++) {
      analyzer.addFrame(render(scene, 1000 + b * 50 + k, motion(b)), b * 1500 + (k * 1000) / (perBlock - 1));
    }
  }
  return analyzer.finish();
}

export const last = (analysis: RunAnalysis) => analysis.results.at(-1)!;
