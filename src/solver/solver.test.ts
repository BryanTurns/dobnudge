import { expect, test } from "vitest";
import { pixelToSky, separation, skyToPixel } from "../geometry";
import type { Solution } from "../types";
import { catalogStars, prepareSolver, solveStars, solveWithReport } from "./index";
import rows from "./data/stars.json";
import photos from "./fixtures/photos.json";
import { log10AtLeast, log10FalseMatches } from "./significance";
import { fakeField, randomCamera, seededRandom, syntheticField, truePixel, TYPICAL_FIELD, type FieldOptions, type TrueCamera } from "./synthetic";
import { disturb, pointingError, trueRotation, WRONG_DEGREES } from "./trial";

prepareSolver();
const degrees = Math.PI / 180;

function run(seed: number, count: number, options: Partial<FieldOptions>, change: Partial<TrueCamera> = {}) {
  let solved = 0;
  for (let i = 0; i < count; i++) {
    const random = seededRandom(seed + i);
    const camera = { ...randomCamera(random), ...change };
    const { stars } = syntheticField(random, camera, rows, { ...TYPICAL_FIELD, ...options });
    const solution = solveStars(stars, camera.width, camera.height);
    if (!solution) continue;
    solved++;
    const { center, corner } = pointingError(solution, camera);
    expect(Math.max(center, corner)).toBeLessThan(WRONG_DEGREES);
  }
  return solved / count;
}

test("the generator's camera and geometry.ts agree", () => {
  const random = seededRandom(1);
  for (let i = 0; i < 20; i++) {
    const camera = randomCamera(random);
    const solution: Solution = { camera, rotation: trueRotation(camera), matchedStars: 0, rmsPx: 0 };
    for (const [ra = 0, dec = 0] of rows.slice(0, 200)) {
      const sky = { ra: ra * degrees, dec: dec * degrees };
      const expected = truePixel(camera, sky);
      if (!expected) continue;
      const actual = skyToPixel(solution, sky);
      expect(actual?.x).toBeCloseTo(expected.x, 4);
      expect(actual?.y).toBeCloseTo(expected.y, 4);
    }
  }
});

test("solves typical fields anywhere on the sky", () => {
  expect(run(100, 40, {})).toBeGreaterThan(0.95);
});

test.each([
  ["many false stars", { real: 10, falseFraction: 0.5 }],
  ["poor brightness and missing stars", { magnitudeError: 0.8, missing: 0.3 }],
  ["a third of the frame blocked", { blocked: 0.33 }],
  ["many stars", { real: 40 }],
])("solves with %s", (_, options) => {
  expect(run(200, 20, options)).toBeGreaterThan(0.85);
});

test.each([
  ["north pole", 0, 89],
  ["south pole", 0, -89],
  ["sparse sky near the galactic pole", 192.9, 27.1],
])("solves at the %s", (_, ra, dec) => {
  expect(run(300, 15, {}, { center: { ra: ra * degrees, dec: dec * degrees } })).toBeGreaterThan(0.8);
});

test("returns null for patterns that are not the sky", () => {
  for (const kind of ["uniform", "clumped", "mirrored"] as const) {
    for (const count of [6, 14]) {
      const random = seededRandom(400 + count);
      const camera = randomCamera(random);
      expect(solveStars(fakeField(random, kind, camera, rows, count), camera.width, camera.height)).toBeNull();
    }
  }
});

test("solves zoomed images when told the zoom, and still never a false one", () => {
  let solved = 0;
  for (let seed = 600; seed < 606; seed++) {
    const random = seededRandom(seed);
    const plain = randomCamera(random);
    const camera = { ...plain, focalPx: 2 * plain.focalPx, k1: 4 * plain.k1 };
    const { stars } = syntheticField(random, camera, rows, { ...TYPICAL_FIELD, real: 20 });
    const solution = solveStars(stars, camera.width, camera.height, { zoom: 2 });
    if (solution) {
      solved++;
      expect(pointingError(solution, camera).corner).toBeLessThan(WRONG_DEGREES);
    }
    for (const kind of ["uniform", "clumped", "mirrored"] as const) {
      expect(solveStars(fakeField(random, kind, camera, rows, 14), camera.width, camera.height, { zoom: 2 })).toBeNull();
    }
  }
  expect(solved).toBeGreaterThan(4);
});

interface Photo {
  name: string;
  width: number;
  height: number;
  zoom: number;
  center: [ra: number, dec: number];
  stars: [x: number, y: number, flux: number][];
}

// Star positions measured in openly licensed photos. The centers come from Astrometry.net's solver.
test.each(photos as unknown as Photo[])("solves a real photo: $name", ({ width, height, zoom, center, stars }) => {
  const solution = solveStars(stars.map(([x, y, flux]) => ({ x, y, flux })), width, height, { zoom });
  const aim = pixelToSky(solution!, { x: (width - 1) / 2, y: (height - 1) / 2 });
  expect(separation(aim, { ra: center[0] * degrees, dec: center[1] * degrees }) / degrees).toBeLessThan(0.1);
});

test("returns null for unusable input", () => {
  expect(solveStars([], 1920, 1080)).toBeNull();
  expect(solveStars(Array.from({ length: 20 }, () => ({ x: 5, y: 5, flux: 1 })), 1920, 1080)).toBeNull();
  expect(solveStars(Array.from({ length: 20 }, (_, i) => ({ x: NaN, y: i, flux: 1 })), 1920, 1080)).toBeNull();
});

test("a wrong lens or direction hint does not stop or mislead it", () => {
  for (let seed = 500; seed < 510; seed++) {
    const random = seededRandom(seed);
    const camera = randomCamera(random);
    const { stars } = syntheticField(random, camera, rows, TYPICAL_FIELD);
    const plain = solveStars(stars, camera.width, camera.height);
    if (!plain) continue;
    const hinted = solveWithReport(stars, camera.width, camera.height, {
      previous: { ...plain, camera: { ...plain.camera, focalPx: plain.camera.focalPx * 1.2 } },
      near: { rotation: disturb(random, trueRotation(camera), 1.5), maxError: 0.4 },
    });
    expect(pointingError(hinted.solution!, camera).corner).toBeLessThan(WRONG_DEGREES);
  }
});

test("recovers when the previous lens has the wrong distortion", () => {
  let solved = 0;
  for (let seed = 800; seed < 810; seed++) {
    const random = seededRandom(seed);
    const camera = { ...randomCamera(random), k1: 0.03 };
    const { stars } = syntheticField(random, camera, rows, { ...TYPICAL_FIELD, real: 20 });
    const previous = { camera: { ...camera, k1: -0.01 }, rotation: trueRotation(camera), matchedStars: 20, rmsPx: 1 };
    const solution = solveStars(stars, camera.width, camera.height, { previous });
    if (!solution) continue;
    solved++;
    expect(pointingError(solution, camera).corner).toBeLessThan(WRONG_DEGREES);
  }
  expect(solved).toBeGreaterThanOrEqual(9);
});

test("a direction hint finds the same pose", () => {
  for (let seed = 600; seed < 610; seed++) {
    const random = seededRandom(seed);
    const camera = randomCamera(random);
    const { stars } = syntheticField(random, camera, rows, TYPICAL_FIELD);
    const near = { rotation: disturb(random, trueRotation(camera), 0.4), maxError: 0.5 };
    const solution = solveStars(stars, camera.width, camera.height, { near });
    if (solution) expect(pointingError(solution, camera).corner).toBeLessThan(WRONG_DEGREES);
  }
});

test("binomial tail", () => {
  expect(10 ** log10AtLeast(2, [0.5, 0.5, 0.5])).toBeCloseTo(0.5, 10);
  expect(10 ** log10AtLeast(1, [0.1, 0.2])).toBeCloseTo(0.28, 10);
  expect(log10AtLeast(3, [0.1, 0.2])).toBe(-Infinity);
});

test("the predicted chance of an accidental match is not optimistic", () => {
  // Random detections over random catalog stars, for one pose, so the chance can be counted.
  const random = seededRandom(700);
  const [width, height, n, m] = [1920, 1080, 12, 48];
  const points = (count: number) => Float64Array.from({ length: 2 * count }, (_, i) => (random() - 0.5) * (i % 2 ? height : width));
  let rare = 0;
  const trials = 4000;
  for (let t = 0; t < trials; t++) {
    const image = points(n);
    const catalog = points(m);
    const residuals: number[] = [];
    const depths: number[] = [];
    for (let i = 0; i < n; i++) {
      let [best, which] = [Infinity, Infinity];
      for (let c = 0; c < m; c++) {
        // Matches are counted with a scaled-up tolerance so that they happen often enough to measure.
        const d = Math.hypot(image[2 * i]! - catalog[2 * c]!, image[2 * i + 1]! - catalog[2 * c + 1]!);
        if (d < best) [best, which] = [d, c];
      }
      residuals.push(best);
      depths.push(which);
    }
    if (log10FalseMatches({ residuals, depths, image, catalog, width, height, unit: 14, trials: 1 }) < -1) rare++;
  }
  expect(rare / trials).toBeLessThan(0.1);
});

test("star list for drawing the sky", () => {
  const stars = catalogStars();
  expect(stars.length).toBeGreaterThan(8000);
  // Vega, J2000 position.
  const vega = { ra: 279.2347 * degrees, dec: 38.7837 * degrees };
  const nearest = stars.reduce((a, b) => (separation(b, vega) < separation(a, vega) ? b : a));
  expect(separation(nearest, vega)).toBeLessThan((1 / 60) * degrees);
  expect(nearest.magnitude).toBeCloseTo(0.03, 1);
});
