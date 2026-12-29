/** The whole of push-to, on a simulated Dobsonian: calibrate on a star, then follow the directions to a target. */
import { expect, test } from "vitest";
import { pixelToSky, separation, skyToPixel, toRaDec, toVector } from "./geometry";
import { calibrationStars, carryAim, deepSkyObjects, pushDirections, starPosition, toAltAz, type AltAz, type Place } from "./sky";
import { apply, DEG, multiply, rotateZ, rotationBetween, transpose } from "./skyview/math";
import { levelCamera } from "./skyview/projection";
import { earthFromSky } from "./skyview/sky-data";
import { catalogStars, solveStars } from "./solver";
import { gaussian, seededRandom, syntheticField, TYPICAL_FIELD, type Random } from "./solver/synthetic";
import type { Mat3, RaDec, Solution } from "./types";

const sky = catalogStars().map((s) => [s.ra / DEG, s.dec / DEG, s.magnitude]);
const messier = deepSkyObjects().filter((o) => /^M ?\d/.test(o.id));
/** Half of what a 30 mm eyepiece shows at 40x. */
const EYEPIECE_RADIUS = 0.65 * DEG;

interface Scope {
  place: Place;
  now: Date;
  /** Where the tube really points. */
  tube: AltAz;
  /** Turns the tube's axes into the camera's. The phone is never clamped on straight. */
  mount: Mat3;
}

const scopeFromSky = ({ place, now, tube }: Scope) => multiply(levelCamera(tube.az, tube.alt), earthFromSky(place, now));
const trueAim = (scope: Scope) => toRaDec(apply(transpose(scopeFromSky(scope)), [0, 0, 1]));

function photograph(random: Random, scope: Scope): Solution | null {
  const rotation = multiply(scope.mount, scopeFromSky(scope));
  const center = toRaDec(apply(transpose(rotation), [0, 0, 1]));
  const up = apply(transpose(rotation), [0, -1, 0]);
  const east = -Math.sin(center.ra) * up[0] + Math.cos(center.ra) * up[1];
  const camera = { width: 1920, height: 1080, focalPx: 1550, k1: 0.02, center, roll: Math.atan2(east, up[2] / Math.cos(center.dec)) };
  return solveStars(syntheticField(random, camera, sky, { ...TYPICAL_FIELD, real: 12 }).stars, 1920, 1080);
}

function visible(positions: RaDec[], place: Place, when: Date, random: Random): RaDec | undefined {
  const up = positions.filter((p) => {
    const { alt } = toAltAz(p, place, when);
    return alt > 25 * DEG && alt < 70 * DEG;
  });
  return up[Math.floor(random() * up.length)];
}

/** How far the target ends up from the middle of the eyepiece, or null if a photo couldn't be solved. */
function session(seed: number): { miss: number; pushes: number } | null {
  const random = seededRandom(seed);
  const place = { lat: (random() * 100 - 45) * DEG, lon: (random() * 360 - 180) * DEG };
  let now = new Date(Date.UTC(2027, 0, 1) + random() * 365 * 86400000);
  const star = visible(calibrationStars().map((s) => starPosition(s, now)), place, now, random)!;
  const target = visible(messier.map((o) => o.position), place, now, random)!;
  const tilt = rotationBetween([0, 0, 1], toVector({ ra: 2 * Math.PI * random(), dec: (90 - 6 * random()) * DEG }));
  const mount = multiply(rotateZ(2 * Math.PI * random()), tilt);
  let scope: Scope = { place, now, tube: toAltAz(star, place, now, { refraction: false }), mount };

  const first = photograph(random, scope);
  const pixel = first && skyToPixel(first, star);
  if (!pixel) return null;
  for (let pushes = 0; pushes < 6; pushes++) {
    const solution = photograph(random, scope);
    if (!solution) return null;
    // The user acts on the directions 20 seconds after the photo.
    now = new Date(now.getTime() + 20000);
    const push = pushDirections(carryAim(pixelToSky(solution, pixel), scope.now, now), target, place, now);
    if (push.separation < 0.25 * DEG) return { miss: separation(trueAim({ ...scope, now }), target), pushes };
    // Nobody pushes exactly as far as told.
    const sloppy = (angle: number) => angle * (1 + 0.04 * gaussian(random)) + 0.1 * DEG * gaussian(random);
    scope = { ...scope, now, tube: { az: scope.tube.az + sloppy(push.turn), alt: scope.tube.alt + sloppy(push.tilt) } };
  }
  return { miss: Infinity, pushes: 6 };
}

test("following the directions puts a Messier object in the eyepiece", () => {
  const all = Array.from({ length: 40 }, (_, seed) => session(9000 + seed));
  const done = all.filter((s) => s !== null);
  expect(done.length).toBeGreaterThan(32);
  for (const { miss } of done) expect(miss).toBeLessThan(EYEPIECE_RADIUS);
  const misses = done.map((s) => s.miss / DEG).sort((a, b) => a - b);
  console.log(`${done.length} of 40 sessions, median miss ${misses[misses.length >> 1]!.toFixed(2)}°, worst ${misses.at(-1)!.toFixed(2)}°, most pushes ${Math.max(...done.map((s) => s.pushes))}`);
});
