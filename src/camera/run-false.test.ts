import { describe, expect, it } from "vitest";
import { RunAnalyzer } from "./run";
import { render, scatter } from "./synthetic";
import { drift, height, last, matched, run, starfield, width } from "./test-helpers";
import { judge, judgeClipping } from "./verdict";

describe("RunAnalyzer without real stars", { timeout: 30_000 }, () => {
  it("counts no stars in star-free runs, with the sky still or moving", () => {
    for (const blotch of [1, 2, 3]) {
      const analysis = run({ width, height, stars: [], blotch, gradient: 20 }, 8);
      expect(analysis.results.map((r) => r.stars.length)).toEqual([0, 0, 0, 0]);
      expect(judge(last(analysis)).kind).toBe("too-few");
    }
  });

  it("still finishes when noise near black throws up many spots", () => {
    const analysis = run({ width: 1280, height: 720, stars: [], sky: 1, noise: 2 }, 8, undefined, 2);
    expect(analysis.results.map((r) => r.blocks)).toEqual([0, 2, 4, 8]);
    expect(last(analysis).stars).toEqual([]);
  });

  it("counts nothing when noise barely lifts above clipped black", () => {
    const analysis = run({ width, height, stars: [], sky: -4, noise: 2 }, 8);
    expect(last(analysis).stars).toEqual([]);
    expect(judgeClipping(analysis.levels).kind).toBe("clipped");
  });

  it("does not count star-like hot pixels once the sky has moved", () => {
    const stars = starfield(25, 41, 15, 80);
    const fixed = scatter(25, width, height, 43).filter((p) => stars.every((s) => Math.hypot(s.x - p.x, s.y - p.y) > 25))
      .map((p) => ({ ...p, peak: 40, sigma: 0.9 }));
    const final = last(run({ width, height, stars, fixed }, 16, (b) => drift(b)));
    const sky = final.stars.filter((s) => s.origin === "sky");
    expect(matched(sky, stars, 2).false).toBe(0);
    expect(sky.length).toBeGreaterThanOrEqual(20);
    expect(final.stars.length - sky.length).toBeLessThanOrEqual(1);
  });

  it("never calls it proven when only fixed spots are in view", () => {
    const fixed = scatter(30, width, height, 47).map((p) => ({ ...p, peak: 40, sigma: 0.9 }));
    const final = last(run({ width, height, stars: [], fixed }, 8));
    expect(final.stars.length).toBeGreaterThanOrEqual(25);
    expect(final.stars.filter((s) => s.origin === "sky")).toEqual([]);
    expect(judge(final).kind).toBe("unproven");
  });

  it("gives no verdict without two halves", () => {
    const analyzer = new RunAnalyzer({ width, height });
    analyzer.addFrame(render({ width, height, stars: [] }, 1), 0);
    expect(judge(analyzer.finish().results.at(-1)).kind).toBe("unproven");
  });
});
