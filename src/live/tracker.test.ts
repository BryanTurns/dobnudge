import { expect, test } from "vitest";
import { separation, toRaDec, toVector } from "../geometry";
import { catalog, toAltAz } from "../sky";
import { apply, DEG, multiply, rotateZ, rotationBetween, transpose } from "../skyview/math";
import { levelCamera } from "../skyview/projection";
import { cameraFromPhone } from "../skyview/sensors";
import { earthFromSky } from "../skyview/sky-data";
import type { Mat3, Solution } from "../types";
import { align, guide, readAlignment } from "./guide";
import { Tracker } from "./tracker";

const place = { lat: 40 * DEG, lon: -90 * DEG };
const T0 = Date.UTC(2027, 0, 2, 0, 42);
const lens = { width: 2160, height: 3840, focalPx: 2739, k1: 0.04 };
const middle = { x: 1079.5, y: 1919.5 };
/** The phone is clamped on a little crooked. */
const mount = multiply(rotateZ(0.1), rotationBetween([0, 0, 1], toVector({ ra: 1, dec: 86 * DEG })));
const target = catalog().find((e) => e.id === "M 31" || e.id === "M31")!;

const cameraFromEarth = (az: number, alt: number) => multiply(mount, levelCamera(az, alt));
const photo = (az: number, alt: number, time: number): Solution => ({
  camera: lens, rotation: multiply(cameraFromEarth(az, alt), earthFromSky(place, new Date(time))), matchedStars: 20, rmsPx: 1,
});

/** What the browser would report. `zero` is the arbitrary direction that alpha counts from. */
function reading(az: number, alt: number, screenAngle: number, zero = 1.234): [number, number, number] {
  const m: Mat3 = multiply(rotateZ(zero), transpose(cameraFromEarth(az, alt)), cameraFromPhone(screenAngle));
  return [Math.atan2(-m[1], m[4]) / DEG, Math.asin(m[7]) / DEG, Math.atan2(-m[6], m[8]) / DEG];
}

for (const angle of [0, 90, 270]) {
  test(`motion sensors carry the aim through a push, screen at ${angle}°`, () => {
    const tracker = new Tracker();
    const start = { az: 200 * DEG, alt: 35 * DEG };
    for (let t = 0; t <= 1000; t += 20) tracker.addReading(T0 + t, ...reading(start.az, start.alt, angle));
    tracker.addFix(photo(start.az, start.alt, T0 + 500), T0 + 500);
    expect(tracker.moving(T0 + 1000)).toBe(false);
    for (let t = 20; t <= 2000; t += 20) {
      tracker.addReading(T0 + 1000 + t, ...reading(start.az + (t / 2000) * 40 * DEG, start.alt + (t / 2000) * 20 * DEG, angle));
    }
    const now = T0 + 3000;
    expect(tracker.moving(now)).toBe(true);
    const truth = toRaDec(apply(transpose(photo(240 * DEG, 55 * DEG, now).rotation), [0, 0, 1]));
    const aim = tracker.aim(middle, now, angle)!;
    expect(separation(aim.position, truth)).toBeLessThan(0.01 * DEG);
    expect(aim.moved!).toBeGreaterThan(30 * DEG);
  });
}

test("without motion sensors the aim only follows the turning sky", () => {
  const tracker = new Tracker();
  tracker.addFix(photo(1, 0.6, T0), T0);
  const now = T0 + 60000;
  const truth = toRaDec(apply(transpose(photo(1, 0.6, now).rotation), [0, 0, 1]));
  const aim = tracker.aim(middle, now, 0)!;
  expect(separation(aim.position, truth)).toBeLessThan(0.01 * DEG);
  expect(aim.moved).toBeNull();
  expect(tracker.moving(now)).toBe(false);
});

test("a new zero for alpha after a pause doesn't throw the aim off", () => {
  const tracker = new Tracker();
  tracker.addReading(T0, ...reading(1, 0.6, 0));
  tracker.addFix(photo(1, 0.6, T0), T0);
  tracker.addReading(T0 + 5000, ...reading(1, 0.6, 0, 3));
  const aim = tracker.aim(middle, T0 + 5000, 0)!;
  expect(aim.moved).toBeNull();
  expect(separation(aim.position, tracker.aim(middle, T0, 0)!.position)).toBeLessThan(0.03 * DEG);
});

test("arrows point the right way, and only the stars can confirm the target", () => {
  const now = new Date(T0);
  const at = toAltAz(target.position!, place, now);
  const offset = (az: number, alt: number, age = 1000, moved: number | null = 0) => {
    const sky = transpose(earthFromSky(place, now));
    const [a, e] = [at.az + az * DEG, at.alt + alt * DEG];
    const position = toRaDec(apply(sky, [Math.cos(e) * Math.sin(a), Math.cos(e) * Math.cos(a), Math.sin(e)]));
    return guide({ position, age, moved }, target, place, now);
  };
  const far = offset(-20, 5);
  expect(far.state).toBe("push");
  expect(far.turn).toMatchObject({ direction: "right", done: false });
  expect(far.turn.degrees).toBeCloseTo(20, 0);
  expect(far.tilt).toMatchObject({ direction: "down", done: false });
  expect(offset(20, -5)).toMatchObject({ turn: { direction: "left" }, tilt: { direction: "up" } });
  expect(offset(0, 5).turn.done).toBe(true);
  expect(offset(0, 0).state).toBe("there");
  expect(offset(0, 0, 1000, 10 * DEG).state).toBe("check");
  expect(offset(0, 0, 20000).state).toBe("check");
  expect(offset(0, 5, 8000, null).old).toBe(true);
  expect(offset(0, 5, 8000).old).toBe(false);
});

test("lining up on a star finds the telescope's pixel", () => {
  const star = catalog().find((e) => e.star && e.id === "Vega")!;
  const at = toAltAz(star.position!, place, new Date(T0));
  const solution = photo(at.az, at.alt, T0);
  const alignment = align(solution, star, T0)!;
  const tracker = new Tracker();
  tracker.addFix(solution, T0);
  expect(separation(tracker.aim(alignment.pixel, T0, 0)!.position, star.position!)).toBeLessThan(0.02 * DEG);
  // The crooked clamp puts it well away from the middle.
  expect(Math.hypot(alignment.pixel.x - middle.x, alignment.pixel.y - middle.y)).toBeGreaterThan(100);
  expect(align(photo(at.az + Math.PI, 0.5, T0), star, T0)).toBeNull();
  expect(readAlignment(JSON.stringify(alignment), T0 + 1000)).toEqual(alignment);
  expect(readAlignment(JSON.stringify(alignment), T0 + 24 * 3600000)).toBeNull();
  for (const bad of [null, "{", "{}", '{"time":1}']) expect(readAlignment(bad, T0)).toBeNull();
});
