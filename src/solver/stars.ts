import type { RaDec } from "../types";
import rows from "./data/stars.json";

export interface CatalogStar extends RaDec {
  /** Visual magnitude. Smaller is brighter. */
  magnitude: number;
}

/**
 * Every catalog star down to magnitude 6.5, brightest first, as individual stars.
 * J2000 axes, with proper motion applied up to 2027. Importing this module does not load the solver.
 */
export function catalogStars(): CatalogStar[] {
  const degree = Math.PI / 180;
  return rows.map(([ra = 0, dec = 0, magnitude = 99]) => ({ ra: ra * degree, dec: dec * degree, magnitude }));
}
