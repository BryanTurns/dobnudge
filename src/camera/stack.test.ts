import { describe, expect, it } from "vitest";
import { detectStars } from "./detect";
import { luminanceFrame } from "./luminance";
import { estimateMotion, motionMap, stackFrames } from "./stack";
import { render, scatter } from "./synthetic";
import { drift, height, matched, optics, starfield, width } from "./test-helpers";

describe("motion", { timeout: 30_000 }, () => {
  it("recovers a shift with roll, despite hot pixels and missing stars", () => {
    const motion = { x: 0.02, y: -0.012, z: 0.01 };
    const map = motionMap(optics, motion);
    const sky = starfield(30, 9, 10, 100).map((s) => ({ x: s.x, y: s.y, flux: s.peak }));
    const hot = scatter(20, width, height, 77).map((p) => ({ ...p, flux: 80 }));
    const moved = sky.slice(6).map((s) => ({ ...map(s), flux: s.flux }));
    const estimate = estimateMotion([...sky, ...hot], [...moved, ...hot], optics)!;
    const at = motionMap(optics, estimate.motion);
    for (const s of sky) expect(Math.hypot(at(s).x - map(s).x, at(s).y - map(s).y)).toBeLessThan(0.3);
  });

  it("refuses to align unrelated star lists", () => {
    let accepted = 0;
    for (let seed = 0; seed < 50; seed++) {
      const list = (s: number) => scatter(12, width, height, s).map((p) => ({ ...p, flux: 1 }));
      if (estimateMotion(list(seed), list(seed + 500), optics)) accepted++;
    }
    expect(accepted).toBeLessThanOrEqual(2);
  });

  it("stacks moved frames back onto the first", () => {
    const stars = starfield(12, 21, 60, 100);
    const motions = [0, 5, 10, 15].map((b) => drift(b));
    const frames = motions.map((m, i) => luminanceFrame(render({ width, height, stars }, i, m), width, height));
    expect(matched(detectStars(stackFrames(frames, motions)), stars, 0.4)).toEqual({ real: 12, false: 0 });
  });
});
