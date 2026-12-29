import { describe, expect, it } from "vitest";
import { toRaDec, toVector } from "../geometry";
import type { RaDec, Vec3 } from "../types";
import { horizonFrame, type Place } from "./horizon";
import { pushDirections, pushInDegrees } from "./push";

const DEG = Math.PI / 180;
const when = new Date("2026-12-30T04:00Z");
const kittPeak = { lat: 31.9583 * DEG, lon: -111.5997 * DEG };
const paranal = { lat: -24.6272 * DEG, lon: -70.4042 * DEG };

/** The J2000 direction at an unrefracted altitude and azimuth, in degrees. */
function skyAt(place: Place, alt: number, az: number): RaDec {
  const frame = horizonFrame(place, when, { refraction: false });
  const wanted = toVector({ ra: az * DEG, dec: alt * DEG });
  const axes: RaDec[] = [{ ra: 0, dec: 0 }, { ra: Math.PI / 2, dec: 0 }, { ra: 0, dec: Math.PI / 2 }];
  const along = axes.map((axis) => {
    const image = frame(axis);
    const v = toVector({ ra: image.az, dec: image.alt });
    return v[0] * wanted[0] + v[1] * wanted[1] + v[2] * wanted[2];
  });
  return toRaDec(along as unknown as Vec3);
}

const push = (place: Place, from: [number, number], to: [number, number]) =>
  pushDirections(skyAt(place, ...from), skyAt(place, ...to), place, when);

describe.each([["northern", kittPeak], ["southern", paranal]])("pushDirections, %s hemisphere", (_name, place) => {
  it("turns right (clockwise from above) for increasing azimuth, and up", () => {
    const p = push(place, [40, 100], [50, 130]);
    expect(p.turn / DEG).toBeCloseTo(30, 6);
    expect(p.tilt / DEG).toBeCloseTo(10, 1);
    expect(pushInDegrees(p).turn.direction).toBe("right");
    expect(pushInDegrees(p).tilt.direction).toBe("up");
  });

  it("takes the short way across north, both ways", () => {
    expect(push(place, [40, 350], [30, 15]).turn / DEG).toBeCloseTo(25, 6);
    expect(push(place, [40, 15], [30, 350]).turn / DEG).toBeCloseTo(-25, 6);
    expect(pushInDegrees(push(place, [40, 15], [30, 350]))).toMatchObject({
      turn: { direction: "left" },
      tilt: { direction: "down" },
    });
  });

  it("puts the bullseye where the target is", () => {
    // Level with the aim and 1° of azimuth right at 60° altitude is half a degree of sky.
    const p = push(place, [60, 359.5], [60, 0.5]);
    expect(p.separation / DEG).toBeCloseTo(0.5, 3);
    expect(p.bearing / DEG).toBeCloseTo(90, 0);
    expect(push(place, [30, 80], [31, 80]).bearing / DEG).toBeCloseTo(0, 6);
    expect(Math.abs(push(place, [30, 80], [29, 80]).bearing / DEG)).toBeCloseTo(180, 3);
    expect(push(place, [30, 80], [30, 79]).bearing / DEG).toBeCloseTo(-90, 0);
  });

  it("flags the zenith, where a small separation needs a large turn", () => {
    const p = push(place, [89, 10], [89, 170]);
    expect(p.nearZenith).toBe(true);
    expect(p.turn / DEG).toBeCloseTo(160, 6);
    expect(p.separation / DEG).toBeLessThan(2);
    // Across the zenith: straight up on the bullseye, whatever the turn says.
    expect(Math.abs(push(place, [89, 10], [89, 190]).bearing / DEG)).toBeCloseTo(0, 1);
    expect(push(place, [60, 10], [70, 170]).nearZenith).toBe(false);
  });

  it("flags targets that have not risen but still points at them", () => {
    const p = push(place, [20, 90], [-10, 100]);
    expect(p.belowHorizon).toBe(true);
    expect(p.turn / DEG).toBeCloseTo(10, 6);
    expect(p.tilt).toBeLessThan(0);
    expect(push(place, [20, 90], [1, 100]).belowHorizon).toBe(false);
  });

  it("is zero on target", () => {
    const p = push(place, [45, 200], [45, 200]);
    expect([p.turn, p.tilt, p.separation]).toEqual([0, 0, 0]);
  });
});
