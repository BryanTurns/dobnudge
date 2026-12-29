import type { RaDec } from "../types";
import { cometPosition, type Comet } from "./comets";
import { deepSkyObjects, type DeepSkyObject } from "./deep-sky";
import { horizonFrame, sunAltitude, type AltAz, type Place } from "./horizon";
import { NEAR_ZENITH } from "./push";

const DEG = Math.PI / 180;
const ARCSEC = DEG / 3600;

const MIN_ALTITUDE = 25 * DEG;
const DARK_ENOUGH = -6 * DEG;
/** Over twice the 1.3° view. Admits M31 and the Pleiades, but not the Hyades. */
const MAX_SIZE = 3 * DEG;
/** Magnitudes lost per unit of air mass. */
const EXTINCTION = 0.25;

/** Typical zenith sky brightness for Bortle classes 1 to 9, in magnitudes per square arcsecond. */
const BORTLE_SKY = [22, 21.9, 21.8, 21.1, 20, 19.2, 18.7, 18.1, 17.5];

/** Sky brightness in magnitudes per square arcsecond for a Bortle class. Accepts halves, such as 5.5. */
export function skyBrightnessFromBortle(bortle: number): number {
  const x = Math.min(Math.max(bortle, 1), 9) - 1;
  const i = Math.min(Math.floor(x), 7);
  return BORTLE_SKY[i]! + (x - i) * (BORTLE_SKY[i + 1]! - BORTLE_SKY[i]!);
}

export interface Suggestion {
  target: DeepSkyObject | Comet;
  kind: "deep-sky" | "comet";
  position: RaDec;
  altAz: AltAz;
  /** Visual magnitude, estimated from blue if need be, before atmospheric losses. */
  magnitude: number;
  /** Only for sorting. Higher is easier to see. */
  score: number;
}

export interface WhatsUp {
  /** Best first. Empty in daylight. */
  suggestions: Suggestion[];
  sunAltitude: number;
  /** The Sun is above -6°, so nothing is suggested. */
  tooBright: boolean;
}

export interface WhatsUpOptions {
  place: Place;
  when: Date;
  /** Magnitudes per square arcsecond. See `skyBrightnessFromBortle`. */
  skyBrightness: number;
  comets?: readonly Comet[];
  limit?: number;
}

const GLOWS = new Set<DeepSkyObject["type"]>(["nebula", "cluster with nebula", "supernova remnant"]);
const STARS = new Set<DeepSkyObject["type"]>(["open cluster", "star group"]);
const NOT_SUGGESTED = new Set<DeepSkyObject["type"]>(["star", "double star", "unknown", "dark nebula", "galaxy group"]);

/** Visual magnitude, or null if the object has no usable one. */
function visualMagnitude({ type, magnitude, magnitudeBand }: DeepSkyObject): number | null {
  if (magnitude === null || magnitudeBand === "V") return magnitude;
  // Blue magnitudes of nebulae come from photographs and say little about the view.
  return GLOWS.has(type) ? null : magnitude - (type === "galaxy" ? 0.8 : 0.5);
}

/** Average brightness over the object's ellipse, in magnitudes per square arcsecond. */
function surfaceBrightness(magnitude: number, { major, minor }: { major: number; minor: number }): number {
  return magnitude + 2.5 * Math.log10((Math.PI / 4) * (major / ARCSEC) * (minor / ARCSEC));
}

/**
 * Ranks what an 8" scope at about 40x can show right now.
 *
 * Magnitudes are first dimmed by 0.25 per air mass. A target must then:
 * - stand at 25° or higher, and be no wider than 3°;
 * - have a total magnitude no fainter than the sky brightness minus 8
 *   (10.4 at Bortle 7.5, 11.6 at Bortle 5.5), or minus 9.5 for comets, which are
 *   diffuse and whose predictions run optimistic;
 * - unless it is made of stars or brighter than magnitude 5, have an average
 *   surface brightness no more than 3.5 magnitudes fainter than the sky's.
 *
 * The score is the margin on total magnitude, plus 2 for Messier objects and
 * minus 2 near the zenith, where a Dobsonian is awkward. Moonlight is not
 * considered: pass a brighter sky.
 */
export function whatsUp({ place, when, skyBrightness, comets = [], limit = 50 }: WhatsUpOptions): WhatsUp {
  const sun = sunAltitude(place, when);
  if (sun > DARK_ENOUGH) return { suggestions: [], sunAltitude: sun, tooBright: true };

  const frame = horizonFrame(place, when);
  const suggestions: Suggestion[] = [];
  const consider = (
    candidate: Omit<Suggestion, "altAz" | "score">,
    faintest: number,
    size: DeepSkyObject["size"],
    bonus: number,
  ) => {
    const altAz = frame(candidate.position);
    if (altAz.alt < MIN_ALTITUDE) return;
    const dimmed = candidate.magnitude + EXTINCTION / Math.sin(altAz.alt);
    if (dimmed > faintest) return;
    if (size && dimmed > 5 && surfaceBrightness(dimmed, size) > skyBrightness + 3.5) return;
    const score = faintest - dimmed + bonus - (altAz.alt > NEAR_ZENITH ? 2 : 0);
    suggestions.push({ ...candidate, altAz, score });
  };

  for (const target of deepSkyObjects()) {
    const { type, size, position, id } = target;
    const magnitude = visualMagnitude(target);
    if (magnitude === null || !size || size.major > MAX_SIZE || NOT_SUGGESTED.has(type)) continue;
    // The few galaxies outside these catalogs are mostly dwarfs that no 8" shows.
    if (type === "galaxy" && !/^(M|NGC |IC )\d/.test(id)) continue;
    const bonus = /^M\d/.test(id) ? 2 : 0;
    consider({ target, kind: "deep-sky", position, magnitude }, skyBrightness - 8, STARS.has(type) ? null : size, bonus);
  }
  for (const target of comets) {
    const { position, magnitude } = cometPosition(target, when, place);
    if (magnitude !== null) consider({ target, kind: "comet", position, magnitude }, skyBrightness - 9.5, null, 0);
  }
  suggestions.sort((a, b) => b.score - a.score);
  return { suggestions: suggestions.slice(0, limit), sunAltitude: sun, tooBright: false };
}
