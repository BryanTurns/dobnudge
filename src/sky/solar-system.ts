import { Body, Equator, Illumination } from "astronomy-engine";
import type { RaDec } from "../types";
import { toObserver, type Place } from "./horizon";
import type { Searchable } from "./search";

const DEG = Math.PI / 180;

export interface SolarSystemBody extends Searchable {
  id: "Sun" | "Moon" | "Mercury" | "Venus" | "Mars" | "Jupiter" | "Saturn" | "Uranus" | "Neptune";
  /** Never send the scope to the Sun: without a solar filter it blinds instantly. */
  kind: "sun" | "moon" | "planet";
}

const planet = (id: SolarSystemBody["id"]): SolarSystemBody => ({ id, names: [], kind: "planet" });

/** What `bodyPosition` can locate. Fixed, so it can be passed to `search`. */
export const SOLAR_SYSTEM: readonly SolarSystemBody[] = [
  { id: "Sun", names: [], kind: "sun" },
  { id: "Moon", names: [], kind: "moon" },
  ...(["Mercury", "Venus", "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"] as const).map(planet),
];

export interface BodyPosition {
  /** J2000 astrometric, as seen from the place: the Moon shifts by up to 1° between places. */
  position: RaDec;
  magnitude: number;
  /** Sunlit fraction of the disk, 0 to 1. Always 1 for the Sun. */
  illuminated: number;
}

/**
 * Where a body is and how bright. The fastest, the Moon, moves 0.5″ a second, so
 * once every few seconds is enough. Reuse the result with `horizonFrame`.
 */
export function bodyPosition({ id }: SolarSystemBody, when: Date, place: Place): BodyPosition {
  const { ra, dec } = Equator(Body[id], when, toObserver(place), false, false);
  const { mag, phase_fraction } = Illumination(Body[id], when);
  return { position: { ra: ra * 15 * DEG, dec: dec * DEG }, magnitude: mag, illuminated: phase_fraction };
}
