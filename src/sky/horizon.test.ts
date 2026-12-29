import { describe, expect, it } from "vitest";
import { separation } from "../geometry";
import horizons from "./fixtures/horizons.json";
import { sunAltitude, toAltAz } from "./horizon";

const DEG = Math.PI / 180;
const ARCMIN = DEG / 60;
const date = (jd: number) => new Date((jd - 2440587.5) * 86400000);

describe("toAltAz", () => {
  // Planets seen from both hemispheres, near the zenith, due north and below the horizon.
  it.each(horizons.altAz as [string, number, number, boolean, number, number, number, number, number][])(
    "matches Horizons at %s (%f, %f), refraction %s, JD %f",
    (_site, lat, lon, refraction, jd, ra, dec, az, alt) => {
      const got = toAltAz({ ra: ra * DEG, dec: dec * DEG }, { lat: lat * DEG, lon: lon * DEG }, date(jd), { refraction });
      const error = separation({ ra: got.az, dec: got.alt }, { ra: az * DEG, dec: alt * DEG });
      expect(error).toBeLessThan(0.36 * ARCMIN);
    },
  );

  it("covers near-zenith, northern and unrisen targets", () => {
    const altitudes = horizons.altAz.map((row) => row[8] as number);
    expect(Math.max(...altitudes)).toBeGreaterThan(87);
    expect(Math.min(...altitudes)).toBeLessThan(-30);
  });
});

describe("sunAltitude", () => {
  it("is day at noon and night at midnight in Greenwich", () => {
    const greenwich = { lat: 51.4779 * DEG, lon: 0 };
    expect(sunAltitude(greenwich, new Date("2026-06-21T12:02Z")) / DEG).toBeCloseTo(90 - 51.4779 + 23.436, 1);
    expect(sunAltitude(greenwich, new Date("2026-12-21T00:00Z")) / DEG).toBeCloseTo(-(90 - 51.4779) - 23.436, 0);
  });
});
