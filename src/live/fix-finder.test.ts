import { expect, test } from "vitest";
import { render } from "../camera/synthetic";
import { pixelToSky, separation, skyToPixel } from "../geometry";
import { catalogStars } from "../solver";
import type { Solution } from "../types";
import { FixFinder, type Attempt } from "./fix-finder";

/** The pose and lens of an iPhone's view of the real sky on 2 January 2027, shrunk to half size. */
const [width, height] = [1080, 1920];
const truth: Solution = {
  camera: { width, height, focalPx: 2738.59 / 2, k1: 0.0408 },
  rotation: [
    -0.42079420454219746, 0.8293549930336218, 0.36756296461137167, -0.4950912932616185, -0.549475490380888, 0.6730239942284529,
    0.7601426502704853, 0.10122737278465582, 0.6418225379642561,
  ],
  matchedStars: 28,
  rmsPx: 1,
};
const middle = { x: 539.5, y: 959.5 };
const stars = catalogStars().filter((s) => s.magnitude < 5).flatMap((s) => {
  const p = skyToPixel(truth, s);
  return p && p.x > 0 && p.y > 0 && p.x < width && p.y < height ? [{ ...p, peak: 40 * 10 ** (-0.4 * (s.magnitude - 2)) }] : [];
});
const frames = (sky: typeof stars, count: number) =>
  Array.from({ length: count }, (_, k) => render({ width, height, stars: sky, sky: 3, noise: 2 }, 70 + k));
const clear = frames(stars, 5);

function feed(finder: FixFinder, pictures: Uint8ClampedArray[], from: number): Attempt[] {
  return pictures.flatMap((rgba, k) => finder.addFrame(rgba, from + k * 250) ?? []);
}

test("a second of video gives the direction, again and again", () => {
  const finder = new FixFinder({ width, height });
  for (const from of [0, 5000]) {
    const [attempt, ...more] = feed(finder, clear, from);
    expect(more).toHaveLength(0);
    expect(attempt).toMatchObject({ from, to: from + 1000, frames: 5 });
    const off = separation(pixelToSky(attempt!.solution!, middle), pixelToSky(truth, middle));
    expect(off * (180 / Math.PI)).toBeLessThan(0.05);
  }
});

test("moving starts the stack over", () => {
  const finder = new FixFinder({ width, height });
  expect(feed(finder, clear.slice(0, 4), 0)).toHaveLength(0);
  finder.reset();
  const [attempt] = feed(finder, clear, 1000);
  expect(attempt).toMatchObject({ from: 1000, frames: 5 });
});

test("a cloudy sky gives no direction and doesn't stack forever", () => {
  const finder = new FixFinder({ width, height });
  const cloudy = frames([], 3);
  const attempts = Array.from({ length: 24 }, (_, k) => finder.addFrame(cloudy[k % 3]!, k * 250)).filter((a) => a !== null);
  expect(attempts.every((a) => a.solution === null)).toBe(true);
  expect(attempts.map((a) => a.from)).toEqual([0, 0, 0, 0, 4250]);
});
