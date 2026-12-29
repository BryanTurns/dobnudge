import { describe, expect, it } from "vitest";
import { analyzeFrame } from "./detect";
import { LevelMeter, luminanceFrame, stretchFrame } from "./luminance";
import { render, scatter } from "./synthetic";
import { detect, height, matched, starfield, width } from "./test-helpers";
import { judgeClipping } from "./verdict";

describe("detectStars", { timeout: 30_000 }, () => {
  it("finds bright stars to a fraction of a pixel, across a strong gradient", () => {
    const stars = starfield(40, 3, 25, 120);
    const found = detect({ width, height, stars, gradient: 60 });
    const result = matched(found, stars, 0.35);
    expect(result.real).toBeGreaterThanOrEqual(39);
    expect(result.false).toBe(0);
  });

  it("finds almost nothing in star-free noise", () => {
    let falseStars = 0;
    for (let seed = 0; seed < 20; seed++) falseStars += detect({ width, height, stars: [], gradient: 20 }, seed).length;
    expect(falseStars).toBeLessThanOrEqual(4);
  });

  // Under one per frame. Real counts also need a match in the other half, tested in run-false.test.ts.
  it("allows for blotchy noise from video processing", () => {
    let falseStars = 0;
    for (let seed = 0; seed < 20; seed++) falseStars += detect({ width, height, stars: [], blotch: 3 }, seed).length;
    expect(falseStars).toBeLessThanOrEqual(20);
  });

  it("finds nothing in black or perfectly flat frames", () => {
    expect(detect({ width, height, stars: [], sky: 0, noise: 0 })).toEqual([]);
    expect(detect({ width, height, stars: [], sky: 40, noise: 0 })).toEqual([]);
  });

  it("rejects single hot pixels", () => {
    const fixed = scatter(50, width, height, 8).map((p) => ({ ...p, peak: 150, sigma: 0 }));
    const report = analyzeFrame(luminanceFrame(render({ width, height, stars: [], fixed }, 1), width, height));
    expect(report.stars.length).toBeLessThanOrEqual(1);
    expect(report.hotPixels).toBeGreaterThanOrEqual(45);
  });

  it("ignores a telescope tube and branches but keeps stars beside them", () => {
    const stars = starfield(30, 5, 40, 120).filter((s) => s.y < 280 && Math.abs(s.x - s.y - 100) > 25);
    const foreground = (x: number, y: number) => (y > 300 + x / 10 ? 45 : Math.abs(x - y - 100) < 4 ? 2 : null);
    const result = matched(detect({ width, height, stars, foreground, gradient: 20 }), stars);
    expect(result.real).toBeGreaterThanOrEqual(stars.length - 1);
    expect(result.false).toBeLessThanOrEqual(1);
  });

  it("measures the relative brightness of stars", () => {
    const [a, b] = detect({ width, height, noise: 0.5, stars: [{ x: 100, y: 100, peak: 100 }, { x: 300, y: 200.4, peak: 50 }] });
    expect(a!.flux / b!.flux).toBeGreaterThan(1.8);
    expect(a!.x).toBeCloseTo(100, 0);
  });
});

describe("levels", { timeout: 30_000 }, () => {
  it("spots a picture frozen by noise reduction", () => {
    const meter = new LevelMeter();
    const frame = render({ width, height, stars: [], sky: 10 }, 1);
    for (let i = 0; i < 3; i++) meter.add(frame, width, height);
    expect(meter.stats()).toMatchObject({ temporalNoise: 0, identicalFrames: 2 });
    expect(judgeClipping(meter.stats()).kind).toBe("rounded");
  });

  it("stretches reversibly", () => {
    const frame = luminanceFrame(render({ width, height, stars: starfield(5, 3, 50, 100) }, 1), width, height);
    const { gray, stretch: s } = stretchFrame(frame);
    const i = gray.findIndex((v) => v > 100 && v < 200);
    const x = s.black + s.soft * Math.sinh((gray[i]! / 255) * Math.asinh((s.white - s.black) / s.soft));
    expect(Math.abs(x / frame.data[i]! - 1)).toBeLessThan(0.03);
  });
});
