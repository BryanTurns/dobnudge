import { describe, expect, it } from "vitest";
import { separation } from "../geometry";
import {
  bodyPosition, calibrationStars, constellationAt, deepSkyObjects, namedStars, parseComets, search,
  skyBrightnessFromBortle, SOLAR_SYSTEM, starPosition, whatsUp,
} from ".";
import horizons from "./fixtures/horizons.json";

const DEG = Math.PI / 180;
const ARCMIN = DEG / 60;
const date = (jd: number) => new Date((jd - 2440587.5) * 86400000);
const sky = (ra: number, dec: number) => ({ ra: ra * DEG, dec: dec * DEG });
const kittPeak = { lat: 31.9583 * DEG, lon: -111.5997 * DEG };
const paranal = { lat: -24.6272 * DEG, lon: -70.4042 * DEG };
const find = (query: string) => search(deepSkyObjects(), query).map(({ id }) => id);

describe("deep-sky search", () => {
  it.each([
    ["M13", "M13"], ["m 13", "M13"], ["Messier 013", "M13"], ["NGC 6205", "M13"], ["NGC 7000", "NGC 7000"],
    ["ngc07000", "NGC 7000"], ["C 20", "NGC 7000"], ["Andromeda", "M31"], ["cats eye", "NGC 6543"],
    ["pleiades", "M45"], ["Horsehead", "B 33"], ["M1", "M1"], ["M40", "M40"],
    // Duplicate entries lead to the real object.
    ["NGC 2244", "NGC 2239"], ["IC 11", "NGC 281"], ["IC 1577", "IC 48"],
  ])("%s finds %s first", (query, id) => expect(find(query)[0]).toBe(id));

  it("offers both readings of the disputed M102", () => {
    expect(find("M102").slice(0, 2).sort()).toEqual(["M101", "NGC 5866"]);
  });

  it("finds nothing for blanks, nonsense and nonexistent entries", () => {
    expect(find(" ")).toEqual([]);
    expect(find("zzz")).toEqual([]);
    expect(find("IC 1064")).toEqual([]);
  });
});

describe("deepSkyObjects", () => {
  it("has every Messier object once, and unique designations", () => {
    const ids = deepSkyObjects().map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    for (let n = 1; n <= 110; n++) if (n !== 102) expect(ids).toContain(`M${n}`);
  });

  it("has complete entries in the right constellation", () => {
    const objects = deepSkyObjects();
    expect(objects.every(({ type, position: p }) => type && p.ra >= 0 && p.ra < 2 * Math.PI && Math.abs(p.dec) <= Math.PI / 2)).toBe(true);
    const agree = objects.filter((o) => constellationAt(o.position).id === o.constellation).length;
    expect(agree / objects.length).toBeGreaterThan(0.99);
  });

  // Positions from Wikidata.
  it.each([["M41", 101.5042, -20.7567], ["M67", 132.825, 11.8], ["M79", 81.0441, -24.5243]])(
    "places %s correctly", (id, ra, dec) => {
      const object = deepSkyObjects().find((o) => o.id === id)!;
      expect(separation(object.position, sky(ra, dec))).toBeLessThan(2 * ARCMIN);
    });
});

describe("named stars", () => {
  it("are found by name and Bayer letter, brightest first", () => {
    const first = (query: string) => search(namedStars(), query)[0]?.id;
    expect(first("arcturus")).toBe("Arcturus");
    expect(first("Alpha Centauri")).toBe("Rigil Kentaurus");
    expect(first("beta ori")).toBe("Rigel");
    expect(first("gamma1 leo")).toBe("Algieba");
    expect(namedStars()[0]?.id).toBe("Sirius");
  });

  it("keep a short bright list for calibration", () => {
    expect(namedStars().length).toBeGreaterThan(500);
    expect(calibrationStars().length).toBeGreaterThan(180);
    expect(calibrationStars().every(({ magnitude }) => magnitude <= 3.5)).toBe(true);
  });

  it("move", () => {
    // Hipparcos position (epoch 2000) and motion of Arcturus, carried to 2027.0 by hand.
    const arcturus = search(namedStars(), "arcturus")[0]!;
    const now = starPosition(arcturus, new Date("2027-01-01T00:00Z"));
    expect(separation(now, sky(213.9153 - (27 * 1.0934) / 3600 / Math.cos(19.1824 * DEG), 19.1824 - (27 * 2) / 3600)))
      .toBeLessThan(0.05 * ARCMIN);
    expect(separation(now, arcturus.position) / ARCMIN).toBeCloseTo(1.03, 1);
  });

  // From the IAU's 2022 list. Its current table had these wrong by degrees when it was imported.
  it.each([["Mizar", 200.9814, 54.9254], ["Alrescha", 30.5117, 2.7638], ["Errai", 354.8367, 77.6323]])(
    "place %s correctly", (id, ra, dec) => {
      expect(separation(search(namedStars(), id)[0]!.position, sky(ra, dec))).toBeLessThan(0.1 * ARCMIN);
    });
});

describe("solar system", () => {
  it.each(horizons.bodies as [string, number, number, string, number, number, number, number, number][])(
    "matches Horizons at %s (%f, %f) for %s, JD %f",
    (_site, lat, lon, id, jd, ra, dec, magnitude, illuminated) => {
      const body = search(SOLAR_SYSTEM, id)[0]!;
      const got = bodyPosition(body, date(jd), { lat: lat * DEG, lon: lon * DEG });
      expect(separation(got.position, sky(ra, dec))).toBeLessThan(0.3 * ARCMIN);
      expect(Math.abs(got.magnitude - magnitude)).toBeLessThan(id === "Moon" ? 1 : 0.3);
      expect(Math.abs(got.illuminated - illuminated / 100)).toBeLessThan(0.01);
    },
  );
});

describe("constellationAt", () => {
  it("names constellations, up to both poles", () => {
    expect(constellationAt(sky(83.8, -5.4))).toEqual({ id: "Ori", name: "Orion" });
    expect(constellationAt({ ra: 0, dec: Math.PI / 2 }).id).toBe("UMi");
    expect(constellationAt({ ra: 6.28, dec: -Math.PI / 2 }).id).toBe("Oct");
  });
});

describe("whatsUp", () => {
  const at = (when: string, bortle: number, place = kittPeak) =>
    whatsUp({ place, when: new Date(when), skyBrightness: skyBrightnessFromBortle(bortle), limit: 1000 });
  const ids = (result: ReturnType<typeof at>) => result.suggestions.map(({ target }) => target.id);

  it("puts winter showpieces first", () => {
    const top = ids(at("2026-12-30T04:00Z", 7.5)).slice(0, 10);
    expect(top).toEqual(expect.arrayContaining(["M45", "M42"]));
  });

  it("drops faint, diffuse galaxies under a bright sky", () => {
    const suburb = ids(at("2026-04-15T05:00Z", 5.5));
    const city = ids(at("2026-04-15T05:00Z", 7.5));
    expect(suburb).toEqual(expect.arrayContaining(["M51", "M81", "M104"]));
    expect(city).toEqual(expect.arrayContaining(["M81", "M104"]));
    for (const id of ["M51", "M101"]) expect(city).not.toContain(id);
    expect(city.length).toBeLessThan(suburb.length);
  });

  it("works from the south and only lists well-placed targets", () => {
    const result = at("2026-07-15T04:00Z", 5.5, paranal);
    expect(ids(result)).toContain("NGC 6397");
    expect(result.suggestions.every(({ altAz }) => altAz.alt >= 25 * DEG)).toBe(true);
    expect(result.suggestions.map(({ score }) => score)).toEqual(
      result.suggestions.map(({ score }) => score).sort((a, b) => b - a),
    );
  });

  it("suggests nothing in daylight", () => {
    expect(at("2026-12-29T19:00Z", 5.5)).toMatchObject({ tooBright: true, suggestions: [] });
  });

  it("includes a comet only when bright enough", () => {
    const { comets } = parseComets(horizons.mpcComets.find(({ line }) => line.includes("78P"))!.line);
    const list = (absoluteMagnitude: number) =>
      whatsUp({
        place: kittPeak, when: new Date("2026-12-30T07:00Z"), skyBrightness: 20, limit: 1000,
        comets: [{ ...comets[0]!, absoluteMagnitude }],
      }).suggestions.filter(({ kind }) => kind === "comet");
    expect(list(-1)).toHaveLength(1);
    expect(list(5.5)).toHaveLength(0);
  });
});
