import { describe, expect, it } from "vitest";
import { RunAnalyzer } from "./run";
import { motionMap, NO_MOTION } from "./stack";
import { random, render } from "./synthetic";
import { drift, height, last, matched, optics, run, starfield, width } from "./test-helpers";
import { judge, judgeClipping, noiseGain } from "./verdict";

describe("RunAnalyzer with stars", { timeout: 30_000 }, () => {
  it("shows more stars as a drifting stack grows, and proves they move with the sky", () => {
    const stars = starfield(50, 31, 2, 60);
    const analysis = run({ width, height, stars, gradient: 15 }, 16, (b) => drift(b));
    const single = analysis.results[0]!;
    const final = last(analysis);
    expect(single.frames).toBe(1);
    expect(final.frames).toBe(48);
    expect(final.stars.length).toBeGreaterThan(single.stars.length + 8);
    expect(matched(final.stars, stars).false).toBe(0);
    expect(final.stars.filter((s) => s.origin === "sky").length).toBeGreaterThan(0.8 * final.stars.length);
    expect(judge(final).kind).toBe("enough");
    const gain = noiseGain(single, final);
    expect(gain.measured / gain.ideal).toBeGreaterThan(0.75);
  });

  it("follows a wobbling scope", () => {
    const stars = starfield(30, 51, 15, 80);
    const next = random(3);
    const wobble = Array.from({ length: 8 }, () => ({ x: (next() - 0.5) * 0.02, y: (next() - 0.5) * 0.02, z: (next() - 0.5) * 0.01 }));
    // Star positions are reported in the first block's frame.
    const map = motionMap(optics, wobble[0]!);
    const final = last(run({ width, height, stars }, 8, (b) => wobble[b]!));
    const result = matched(final.stars, stars.map(map), 1);
    expect(result.real).toBeGreaterThanOrEqual(26);
    expect(result.false).toBe(0);
  });

  it("doesn't count stars twice after a bump, wherever it falls", () => {
    const stars = starfield(30, 81, 25, 80);
    const bumped = { x: 0.15, y: 0.1, z: 0 };
    for (const badBlock of [0, 1]) {
      const analyzer = new RunAnalyzer({ width, height, targetBlocks: 4 });
      for (let b = 0; b < 9; b++) {
        const motion = b === badBlock ? bumped : NO_MOTION;
        for (let k = 0; k < 2; k++) analyzer.addFrame(render({ width, height, stars }, b * 9 + k, motion), b * 1500 + k * 1000);
      }
      const final = last(analyzer.finish());
      expect(final.blocks).toBe(4);
      const result = matched(final.stars, stars);
      expect(result.real).toBeGreaterThanOrEqual(27);
      expect(result.false).toBe(0);
    }
  });

  it("drops blocks hidden by cloud", () => {
    const stars = starfield(30, 61, 25, 80);
    const analyzer = new RunAnalyzer({ width, height, targetBlocks: 4 });
    for (let b = 0; b < 7; b++) {
      const cloudy = b === 2 || b === 3;
      for (let k = 0; k < 2; k++) analyzer.addFrame(render({ width, height, stars: cloudy ? [] : stars }, b * 9 + k), b * 1500 + k * 1000);
    }
    const analysis = analyzer.finish();
    expect(analysis.blocks.filter((b) => !b.used)).toHaveLength(2);
    expect(last(analysis).blocks).toBe(4);
    expect(last(analysis).stars.length).toBeGreaterThanOrEqual(27);
  });

  it("can't bring back stars that never rise above black, and says so", () => {
    const stars = starfield(30, 71, 2, 4);
    const lost = run({ width, height, stars, sky: -5, noise: 0.5 }, 8);
    expect(last(lost).stars).toEqual([]);
    expect(judgeClipping(lost.levels).kind).toBe("clipped");
    const kept = run({ width, height, stars, sky: 10, noise: 1 }, 8);
    expect(last(kept).stars.length).toBeGreaterThanOrEqual(25);
    expect(judgeClipping(kept.levels).kind).toBe("clear");
  });
});
