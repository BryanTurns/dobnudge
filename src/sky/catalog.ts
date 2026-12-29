import type { RaDec } from "../types";
import { deepSkyObjects, type DeepSkyObject } from "./deep-sky";
import type { Place } from "./horizon";
import type { Searchable } from "./search";
import { bodyPosition, SOLAR_SYSTEM, type SolarSystemBody } from "./solar-system";
import { namedStars, starPosition, type NamedStar } from "./stars";

/** Anything with a fixed name: a solar system body, a named star or a deep-sky object. */
export interface CatalogEntry extends Searchable {
  /** Such as "M42, Great Orion Nebula". */
  title: string;
  /** Such as "open cluster". */
  type: string;
  /** Null for solar system bodies. */
  magnitude: number | null;
  /** J2000. Null for solar system bodies, which move. */
  position: RaDec | null;
  body?: SolarSystemBody;
  star?: NamedStar;
  deepSky?: DeepSkyObject;
}

const isDesignation = (name: string) => /^\p{L}+ ?\d/u.test(name);

/** The name people use, if there is one besides catalog numbers. */
export const commonName = (object: Searchable) => object.names.find((name) => !isDesignation(name));

let entries: readonly CatalogEntry[] | undefined;

/** Everything `search` can look through at once. The Sun is included, so telescope screens must leave it out. */
export function catalog(): readonly CatalogEntry[] {
  return (entries ??= [
    ...SOLAR_SYSTEM.map((body): CatalogEntry => ({
      id: body.id, names: body.names, title: body.id, magnitude: null, position: null, body,
      type: body.kind === "planet" ? "planet" : body.kind === "moon" ? "Moon" : "Sun",
    })),
    ...namedStars().map((star): CatalogEntry => ({
      id: star.id, names: star.names, type: "star", magnitude: star.magnitude, position: star.position, star,
      title: star.designation ? `${star.id} (${star.designation})` : star.id,
    })),
    ...deepSkyObjects().map((deepSky): CatalogEntry => {
      const common = commonName(deepSky);
      const { id, names, type, magnitude, position } = deepSky;
      return { id, names, type, magnitude, position, deepSky, title: common ? `${id}, ${common}` : id };
    }),
  ]);
}

export function catalogPosition({ body, star, position }: CatalogEntry, when: Date, place: Place): RaDec {
  if (body) return bodyPosition(body, when, place).position;
  return star ? starPosition(star, when) : position!;
}
