/** What there is to draw, built from the sky module. The only file here that depends on it. */
import { toRaDec, toVector } from "../geometry";
import {
  bodyPosition, catalog, commonName, constellationAt, deepSkyObjects, horizonFrame, namedStars, search, SOLAR_SYSTEM,
  starPosition, type CatalogEntry, type DeepSkyObject, type Place, type Searchable,
} from "../sky";
import type { Mat3, RaDec, Vec3 } from "../types";
import { constellationFigures } from "./constellations";
import { angleBetween, DEG, dot } from "./math";

export interface SkyObject {
  id: string;
  /** Written next to it on the map. Empty for stars without a name. */
  label: string;
  title: string;
  kind: "star" | "sun" | "moon" | "planet" | "deep-sky" | "constellation";
  /** Such as "globular cluster". */
  type: string;
  magnitude: number | null;
  /** J2000 unit vector. */
  vector: Vec3;
  /** Sunlit fraction, for the Moon and planets. */
  illuminated?: number;
}

/** A star without a name, as in the solver's catalog. */
export interface PlainStar extends RaDec {
  magnitude: number;
}

const FAINTEST_DEEP_SKY = 10;
const SAME_STAR = (3 / 60) * DEG;

/** Named stars plus any others given, brightest first. */
export function buildStars(when: Date, others: readonly PlainStar[] = []): SkyObject[] {
  const stars = namedStars().map((star): SkyObject => ({
    id: star.id,
    label: star.id,
    title: star.designation ? `${star.id} (${star.designation})` : star.id,
    kind: "star",
    type: "star",
    magnitude: star.magnitude,
    vector: toVector(starPosition(star, when)),
  }));
  // Compare only with named stars in the same strip of declination.
  const strips = new Map<number, SkyObject[]>();
  const strip = (v: Vec3) => Math.floor(Math.asin(v[2]) / SAME_STAR);
  for (const star of stars) strips.set(strip(star.vector), [...(strips.get(strip(star.vector)) ?? []), star]);
  others.forEach((other, i) => {
    const vector = toVector(other);
    const at = strip(vector);
    const known = [at - 1, at, at + 1].some((s) =>
      strips.get(s)?.some((star) => Math.abs(star.magnitude! - other.magnitude) < 1.5 && dot(star.vector, vector) > Math.cos(SAME_STAR)),
    );
    if (known) return;
    stars.push({ id: `star-${i}`, label: "", title: "Unnamed star", kind: "star", type: "star", magnitude: other.magnitude, vector });
  });
  return stars.sort((a, b) => a.magnitude! - b.magnitude!);
}

const SKIPPED = new Set<DeepSkyObject["type"]>(["star", "double star", "unknown", "dark nebula"]);

/** Messier objects and others with a common name, brightest first. */
export function buildDeepSky(): SkyObject[] {
  return deepSkyObjects()
    .filter((o) => !SKIPPED.has(o.type) && o.magnitude !== null && o.magnitude <= FAINTEST_DEEP_SKY)
    .flatMap((o): SkyObject[] => {
      const common = commonName(o);
      if (!/^M ?\d/.test(o.id) && !common) return [];
      return [{
        id: o.id,
        label: o.id,
        title: common ? `${o.id}, ${common}` : o.id,
        kind: "deep-sky",
        type: o.type,
        magnitude: o.magnitude,
        vector: toVector(o.position),
      }];
    })
    .sort((a, b) => a.magnitude! - b.magnitude!);
}

/** The Sun, Moon and planets. They move, so call this again every few seconds. */
export function buildBodies(when: Date, place: Place): SkyObject[] {
  return SOLAR_SYSTEM.map((body): SkyObject => {
    const { position, magnitude, illuminated } = bodyPosition(body, when, place);
    return {
      id: body.id,
      label: body.id,
      title: body.id,
      kind: body.kind,
      type: body.kind === "planet" ? "planet" : body.kind === "moon" ? "Moon" : "Sun",
      magnitude,
      vector: toVector(position),
      illuminated,
    };
  });
}

/** Rotates J2000 to east, north, up. Leaves out refraction, which is under 0.1° above 10°. */
export function earthFromSky(place: Place, when: Date): Mat3 {
  const toAltAz = horizonFrame(place, when, { refraction: false });
  const column = (v: Vec3): Vec3 => {
    const { alt, az } = toAltAz(toRaDec(v));
    return [Math.cos(alt) * Math.sin(az), Math.cos(alt) * Math.cos(az), Math.sin(alt)];
  };
  const [x, y, z] = [column([1, 0, 0]), column([0, 1, 0]), column([0, 0, 1])];
  return [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]];
}

export function constellationOf(vector: Vec3): string {
  const { id, name } = constellationAt(toRaDec(vector));
  // Astronomy Engine misspells a few names, such as "Antila".
  return constellationFigures().find((figure) => figure.id === id)?.name ?? name;
}

/**
 * What the user may have been pointing at, best guess first: bright, easy to
 * recognize, and at about the altitude the phone reports. Never the Sun.
 */
export function alignmentCandidates(
  objects: readonly SkyObject[],
  toEarth: (vector: Vec3) => Vec3,
  aim: Vec3,
  altitude: number,
  maxDifference: number,
): SkyObject[] {
  const score = (o: SkyObject) => angleBetween(toEarth(o.vector), aim) / (20 * DEG) + Math.max(-1, o.magnitude!);
  return objects
    .filter((o) => {
      if (!o.label || o.kind === "sun" || o.kind === "deep-sky" || o.magnitude === null || o.magnitude > 2.6) return false;
      const alt = Math.asin(toEarth(o.vector)[2]);
      return alt > 0 && Math.abs(alt - altitude) <= maxDifference;
    })
    .sort((a, b) => score(a) - score(b));
}

interface Constellation extends Searchable {
  vector: Vec3;
}

let searchable: readonly (CatalogEntry | Constellation)[] | undefined;

/** Finds anything with a name: solar system bodies, constellations, stars and all deep-sky objects, drawn or not. */
export function searchSky(query: string, bodies: readonly SkyObject[], when: Date, limit = 12): SkyObject[] {
  searchable ??= [
    ...constellationFigures().map(({ id, name, anchors }): Constellation => ({ id: name, names: [id], vector: anchors[0]! })),
    ...catalog(),
  ];
  return search(searchable, query, limit).flatMap((found): SkyObject[] => {
    const { id } = found;
    if ("vector" in found) return [{ id, label: id, title: id, kind: "constellation", type: "constellation", magnitude: null, vector: found.vector }];
    if (found.body) return bodies.filter((b) => b.id === id);
    const { title, type, magnitude, star, position } = found;
    const vector = toVector(star ? starPosition(star, when) : position!);
    return [{ id, label: id, title, kind: star ? "star" : "deep-sky", type, magnitude, vector }];
  });
}
