import { describe, expect, it } from "vitest";
import { bodyPosition, SOLAR_SYSTEM } from "../sky";
import { catalogStars } from "../solver/stars";
import { toVector } from "../geometry";
import type { Vec3 } from "../types";
import { constellationFigures } from "./constellations";
import { angleBetween, apply, DEG } from "./math";
import { earthAngles, earthVector } from "./projection";
import { alignmentCandidates, buildBodies, buildDeepSky, buildStars, constellationOf, earthFromSky, searchSky } from "./sky-data";

const GREENWICH = { lat: 51.4769 * DEG, lon: 0 };
const now = new Date("2026-06-01T00:00:00Z");
const stars = buildStars(now);
const star = (id: string) => stars.find((s) => s.id === id)!;

describe("sky to earth", () => {
  it("matches Meeus, Astronomical Algorithms, example 13.b: Venus from the US Naval Observatory", () => {
    const place = { lat: (38 + 55 / 60 + 17 / 3600) * DEG, lon: -(77 + 3 / 60 + 56 / 3600) * DEG };
    const when = new Date("1987-04-10T19:21:00Z");
    const venus = toVector(bodyPosition(SOLAR_SYSTEM.find((b) => b.id === "Venus")!, when, place).position);
    const { az, alt } = earthAngles(apply(earthFromSky(place, when), venus));
    expect(Math.abs(az / DEG - 248.0337)).toBeLessThan(0.02); // Meeus counts from the south: 68.0337
    expect(Math.abs(alt / DEG - 15.1249)).toBeLessThan(0.02);
  });

  it("puts Polaris in the north at about the latitude, and Sirius due south at its highest", () => {
    const polaris = earthAngles(apply(earthFromSky(GREENWICH, now), star("Polaris").vector));
    expect(Math.abs(polaris.alt - GREENWICH.lat) / DEG).toBeLessThan(0.8);
    expect(angleBetween(earthVector(polaris.az, 0), [0, 1, 0]) / DEG).toBeLessThan(1.5);
    // Sirius culminates at 90 - latitude + declination.
    let highest = { az: 0, alt: -1 };
    for (let minute = 0; minute < 1440; minute++) {
      const at = earthAngles(apply(earthFromSky(GREENWICH, new Date(now.getTime() + minute * 60000)), star("Sirius").vector));
      if (at.alt > highest.alt) highest = at;
    }
    expect(highest.alt / DEG).toBeCloseTo(90 - 51.4769 - 16.75, 1);
    expect(Math.abs(highest.az / DEG - 180)).toBeLessThan(0.3);
  });
});

describe("objects", () => {
  it("merges unnamed stars without doubling the named ones", () => {
    const merged = buildStars(now, [
      { ra: 279.2366 * DEG, dec: 38.7858 * DEG, magnitude: 0.03 }, // Vega
      { ra: 100 * DEG, dec: 0, magnitude: 5 },
    ]);
    expect(merged.length).toBe(stars.length + 1);
    expect(merged.filter((s) => s.label === "").length).toBe(1);
    expect(merged.every((s, i) => i === 0 || s.magnitude! >= merged[i - 1]!.magnitude!)).toBe(true);
  });

  it("includes the well-known deep-sky objects under their common names", () => {
    const titles = buildDeepSky().map((o) => o.title);
    expect(titles).toContain("M31, Andromeda Galaxy");
    expect(buildDeepSky().map((o) => o.id)).toContain("M13");
  });

  it("never offers the Sun for alignment", () => {
    const noon = new Date("2026-06-21T12:00:00Z");
    const toEarth = (v: Vec3) => apply(earthFromSky(GREENWICH, noon), v);
    const bodies = buildBodies(noon, GREENWICH);
    const sun = toEarth(bodies.find((b) => b.id === "Sun")!.vector);
    const names = alignmentCandidates([...bodies, ...stars], toEarth, sun, Math.asin(sun[2]), 12 * DEG).map((o) => o.id);
    expect(names.length).toBeGreaterThan(0);
    expect(names).not.toContain("Sun");
  });

  it("never offers a star without a name, however bright", () => {
    const all = buildStars(now, catalogStars());
    const bright = all.filter((s) => !s.label && s.magnitude! < 2.6);
    expect(bright.length).toBeGreaterThan(0);
    for (const { vector } of bright) {
      const names = alignmentCandidates(all, (v) => v, vector, Math.asin(vector[2]), 12 * DEG).map((o) => o.label);
      expect(names).not.toContain("");
    }
  });

  it("offers only stars at about the right altitude, the nearest bright one first", () => {
    const frame = earthFromSky(GREENWICH, now);
    const toEarth = (v: Vec3) => apply(frame, v);
    const vega = toEarth(star("Vega").vector);
    const { az, alt } = earthAngles(vega);
    const found = alignmentCandidates(stars, toEarth, earthVector(az + 15 * DEG, alt), alt, 12 * DEG);
    expect(found[0]!.id).toBe("Vega");
    for (const o of found) expect(Math.abs(Math.asin(toEarth(o.vector)[2]) - alt) / DEG).toBeLessThanOrEqual(12);
  });
});

describe("the solver's catalog", () => {
  it("adds faint stars without doubling the named ones", () => {
    const all = buildStars(now, catalogStars());
    expect(all.length).toBeGreaterThan(8000);
    const unnamed = all.filter((s) => !s.label);
    for (const id of ["Sirius", "Vega", "Arcturus", "Polaris", "Betelgeuse"]) {
      expect(unnamed.some((s) => angleBetween(s.vector, star(id).vector) < 0.05 * DEG), id).toBe(false);
    }
  });
});

describe("constellation figures", () => {
  const figures = constellationFigures();
  it("covers all 88, each line once", () => {
    expect(figures.length).toBe(88);
    for (const { id, lines, anchors } of figures) {
      expect(lines.length, id).toBeGreaterThan(0);
      expect(anchors.length, id).toBe(id === "Ser" ? 2 : 1);
    }
  });
  it("runs through the right stars", () => {
    const touches = (id: string, name: string) =>
      figures.find((f) => f.id === id)!.lines.flat().some((v) => angleBetween(v, star(name).vector) < 0.1 * DEG);
    for (const [id, name] of [["Ori", "Betelgeuse"], ["Ori", "Rigel"], ["UMa", "Dubhe"], ["Lyr", "Vega"], ["Cru", "Acrux"], ["Sco", "Antares"]] as const)
      expect(touches(id, name), `${id} ${name}`).toBe(true);
  });
  it("stays inside the IAU boundaries of its own constellation", () => {
    for (const { name, lines } of figures) {
      const inside = lines.flat().filter((v) => constellationOf(v) === name).length;
      expect(inside / lines.flat().length, name).toBeGreaterThan(0.79);
    }
  });
});

describe("search", () => {
  const when = new Date("2027-01-15T22:00:00Z");
  const bodies = buildBodies(when, { lat: 0.7, lon: 0 });
  const first = (query: string) => searchSky(query, bodies, when)[0];
  it("finds planets, constellations, stars and deep-sky objects", () => {
    expect(first("saturn")).toMatchObject({ id: "Saturn", kind: "planet" });
    expect(first("Orion")).toMatchObject({ id: "Orion", kind: "constellation" });
    expect(first("betelg")).toMatchObject({ id: "Betelgeuse", kind: "star" });
    expect(first("m42")).toMatchObject({ kind: "deep-sky", title: "M42, Great Orion Nebula" });
    expect(searchSky("orion", bodies, when).map((o) => o.id)).toContain("M42");
  });
  it("gives an object that is also drawn the same id and place", () => {
    const drawn = [...buildStars(when), ...buildDeepSky(), ...bodies];
    for (const name of ["Vega", "M31", "Jupiter"]) {
      const object = first(name)!;
      expect(angleBetween(object.vector, drawn.find((o) => o.id === object.id)!.vector)).toBeLessThan(1e-6);
    }
  });
  it("finds objects too faint to be drawn", () => {
    expect(buildDeepSky().some((o) => o.id === "NGC 7318")).toBe(false);
    expect(first("NGC 7317")).toMatchObject({ kind: "deep-sky" });
  });
});
