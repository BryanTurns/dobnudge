import { expect, test } from "vitest";
import { detectStars, luminanceFrame } from "../camera";
import { render } from "../camera/synthetic";
import rows from "./data/stars.json";
import { solveStars } from "./index";
import { randomCamera, seededRandom, truePixel } from "./synthetic";
import { pointingError } from "./trial";

test("solves rendered 8-bit frames through the real star detector", { timeout: 30_000 }, () => {
  let solved = 0;
  for (let seed = 0; seed < 5; seed++) {
    const camera = randomCamera(seededRandom(seed));
    const { width, height } = camera;
    const stars = rows.flatMap(([ra = 0, dec = 0, magnitude = 99]) => {
      const p = truePixel(camera, { ra: (ra * Math.PI) / 180, dec: (dec * Math.PI) / 180 });
      const inside = p && p.x > 0 && p.y > 0 && p.x < width && p.y < height;
      // A magnitude 4 star peaks 12 codes above the sky, with noise of 2.
      return inside ? [{ ...p, peak: 12 * 10 ** (-0.4 * (magnitude - 4)) }] : [];
    });
    const found = detectStars(luminanceFrame(render({ width, height, stars, gradient: 15 }, seed), width, height));
    const solution = solveStars(found, width, height);
    if (!solution) continue;
    solved++;
    expect(pointingError(solution, camera).corner).toBeLessThan(0.3);
  }
  expect(solved).toBeGreaterThanOrEqual(4);
});
