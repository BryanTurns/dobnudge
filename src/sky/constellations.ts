import { Constellation } from "astronomy-engine";
import type { RaDec } from "../types";

export interface ConstellationName {
  /** IAU abbreviation, such as "Ori". */
  id: string;
  /** Latin name, such as "Orion". */
  name: string;
}

/** The constellation whose IAU boundary contains a J2000 direction. */
export function constellationAt({ ra, dec }: RaDec): ConstellationName {
  // Rounding can put a pole just past 90°, which the library rejects.
  const degrees = Math.min(90, Math.max(-90, (dec * 180) / Math.PI));
  const { symbol, name } = Constellation((ra * 12) / Math.PI, degrees);
  return { id: symbol, name };
}
