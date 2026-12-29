import { describe, expect, it } from "vitest";
import { separation } from "../geometry";
import { cometElementsAge, cometPosition, parseComets, type Comet } from "./comets";
import horizons from "./fixtures/horizons.json";
import { search } from "./search";

const DEG = Math.PI / 180;
const ARCMIN = DEG / 60;
const date = (jd: number) => new Date((jd - 2440587.5) * 86400000);
const sky = (ra: number, dec: number) => ({ ra: ra * DEG, dec: dec * DEG });

function comet(name: string, e: (typeof horizons.comets)[number]["elements"]): Comet {
  return {
    id: name, names: [], q: e.q, e: e.e, inclination: e.i * DEG, node: e.node * DEG, peri: e.peri * DEG,
    perihelion: e.tp, epoch: e.epoch, absoluteMagnitude: 5, slope: 4,
  };
}

describe("cometPosition", () => {
  // Horizons' own elements, within 11 days of perihelion for most. Eccentricities run from
  // 0.71 to 6.1, including exactly 1, 1 ± 0.00001 and a sungrazer at 0.008 AU.
  it.each(horizons.comets)("matches Horizons for $name (e = $elements.e)", ({ name, elements, positions }) => {
    for (const [jd, ra, dec, sun, earth] of positions as [number, number, number, number, number][]) {
      const got = cometPosition(comet(name, elements), date(jd));
      expect(separation(got.position, sky(ra, dec))).toBeLessThan(0.06 * ARCMIN);
      expect(got.sunDistance).toBeCloseTo(sun, 4);
      expect(got.earthDistance).toBeCloseTo(earth, 4);
    }
  });

  it.each(horizons.mpcComets)("matches Horizons from the published line $line", ({ line, positions }) => {
    const [parsed] = parseComets(line).comets;
    for (const [jd, ra, dec] of positions as [number, number, number][]) {
      expect(separation(cometPosition(parsed!, date(jd)).position, sky(ra, dec))).toBeLessThan(1 * ARCMIN);
    }
  });

  it("matches the magnitudes in the MPC ephemeris service", () => {
    // https://minorplanetcenter.net/iau/MPEph/MPEph.html, for 2026-12-29 00:00 UT, from the same elements.
    const published: Record<string, number> = { "2P": 14.5, "78P": 14.4, "161P": 11.6, "C/2024 E1": 16.9, "C/2026 S1": 20.6 };
    const { comets } = parseComets(horizons.mpcComets.map(({ line }) => line).join("\n"));
    for (const [id, magnitude] of Object.entries(published)) {
      const found = comets.find((c) => c.id === id)!;
      const got = cometPosition(found, new Date("2026-12-29T00:00Z")).magnitude!;
      expect(Math.abs(got - magnitude)).toBeLessThan(0.06);
    }
  });

  it("shifts by parallax when a place is given", () => {
    const near = comet("near", { ...horizons.comets[0]!.elements });
    const when = date(near.perihelion);
    const { earthDistance, position } = cometPosition(near, when);
    const seen = cometPosition(near, when, { lat: -24.6272 * DEG, lon: -70.4042 * DEG }).position;
    expect(separation(position, seen)).toBeGreaterThan(0);
    expect(separation(position, seen)).toBeLessThan(((8.8 / 3600) * DEG) / earthDistance);
  });

  it("repeats an elliptical orbit after one period", () => {
    const encke = horizons.comets.find(({ name }) => name === "2P")!;
    const c = comet("2P", encke.elements);
    const period = 365.2568983 * (c.q / (1 - c.e)) ** 1.5;
    const sun = (jd: number) => cometPosition(c, date(jd)).sunDistance;
    // The light time differs between the two dates, hence the loose match.
    expect(sun(c.perihelion + 200 + 3 * period)).toBeCloseTo(sun(c.perihelion + 200), 1);
  });
});

describe("parseComets", () => {
  const line = horizons.mpcComets[0]!.line;

  it("reads designation, name and epoch", () => {
    const [parsed] = parseComets(line).comets;
    expect(parsed).toMatchObject({ id: "C/2026 S1", names: ["Euclid", "2026 S1"], epoch: 2461403.5, absoluteMagnitude: 6.4, slope: 4 });
    expect(cometElementsAge(parsed!, new Date("2027-02-27T00:00Z"))).toBeCloseTo(60, 2);
    expect(cometElementsAge(parsed!, new Date("2026-12-19T00:00Z"))).toBeCloseTo(10, 2);
  });

  it("finds comets by name or designation", () => {
    const { comets } = parseComets(horizons.mpcComets.map((c) => c.line).join("\n"));
    expect(search(comets, "encke")[0]?.id).toBe("2P");
    expect(search(comets, "2026 s1")[0]?.id).toBe("C/2026 S1");
  });

  it("skips bad lines and survives an error page", () => {
    const junk = "              **** 01  1       0.00      0.00        0         0         0                  9.0  4.0";
    expect(parseComets(`${junk}\n${line}\n\n`)).toMatchObject({ comets: [{ id: "C/2026 S1" }], rejected: 1 });
    expect(parseComets("<!doctype html>\n<h1>503</h1>").comets).toEqual([]);
    expect(parseComets("")).toEqual({ comets: [], rejected: 0 });
  });

  it("accepts a line with no epoch or magnitude", () => {
    const bare = `${line.slice(0, 81)}${" ".repeat(19)}${line.slice(100)}`;
    const [parsed] = parseComets(bare).comets;
    expect(parsed).toMatchObject({ epoch: null, absoluteMagnitude: null });
    expect(cometElementsAge(parsed!, new Date())).toBeNull();
    expect(cometPosition(parsed!, new Date("2027-01-01T00:00Z")).magnitude).toBeNull();
  });
});
