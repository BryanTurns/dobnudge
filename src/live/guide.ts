/** Turns the aim into what the page shows. Nothing here touches the DOM. */
import { inPicture, middleOf, targetPosition } from "../camera/aim";
import { calibrationStars, catalog, pushDirections, type CatalogEntry, type Place } from "../sky";
import type { Pixel, Solution } from "../types";
import type { Aim } from "./tracker";

const DEG = Math.PI / 180;
/** A 30 mm eyepiece on a 1200 mm scope shows 0.65° to each side. */
const REACHED = 0.3 * DEG;
/** An arrow goes away once its direction is this close. */
const CLOSE_ENOUGH = 0.15 * DEG;
/** Motion sensors alone aren't trusted to say the target is reached. */
const CHECKED_MOVE = 0.15 * DEG;
const CHECKED_AGE_MS = 6000;
const OLD_MS = 30000;
const OLD_WITHOUT_SENSORS_MS = 5000;

export interface Arrow {
  direction: "left" | "right" | "up" | "down";
  degrees: number;
  done: boolean;
}

export interface Guidance {
  /** "check": probably there, but the stars haven't confirmed it since the scope moved. */
  state: "push" | "check" | "there" | "below-horizon";
  turn: Arrow;
  tilt: Arrow;
  nearZenith: boolean;
  /** Nothing confirmed the direction for too long. */
  old: boolean;
}

export function guide({ position, age, moved }: Aim, target: CatalogEntry, place: Place, now: Date): Guidance {
  const push = pushDirections(position, targetPosition(target, now), place, now);
  const reached = push.separation < REACHED;
  const checked = age < CHECKED_AGE_MS && (moved === null || moved < CHECKED_MOVE);
  // A turn covers less sky the higher the scope points.
  const turnOnSky = Math.abs(push.turn) * Math.cos(push.target.alt);
  return {
    state: push.belowHorizon ? "below-horizon" : reached ? (checked ? "there" : "check") : "push",
    turn: { direction: push.turn < 0 ? "left" : "right", degrees: Math.abs(push.turn) / DEG, done: reached || turnOnSky < CLOSE_ENOUGH },
    tilt: { direction: push.tilt < 0 ? "down" : "up", degrees: Math.abs(push.tilt) / DEG, done: reached || Math.abs(push.tilt) < CLOSE_ENOUGH },
    nearZenith: push.nearZenith,
    old: age > (moved === null ? OLD_WITHOUT_SENSORS_MS : OLD_MS),
  };
}

const PLANETS = ["Venus", "Mars", "Jupiter", "Saturn"];

/** Bright stars and planets in the picture, nearest to its middle first, because the scope points about there. */
export function alignmentStars(solution: Solution, when: Date, limit = 6): CatalogEntry[] {
  const bright = new Set(calibrationStars().map((s) => s.id));
  const middle = middleOf(solution);
  return catalog()
    .filter((e) => (e.star ? bright.has(e.id) : PLANETS.includes(e.id)))
    .flatMap((entry) => {
      const pixel = inPicture(solution, targetPosition(entry, when));
      return pixel ? [{ entry, distance: Math.hypot(pixel.x - middle.x, pixel.y - middle.y) }] : [];
    })
    .sort((a, b) => a.distance - b.distance)
    .slice(0, limit)
    .map(({ entry }) => entry);
}

/** Which pixel the telescope looks at, learned from a star in the middle of the eyepiece. */
export interface Alignment {
  pixel: Pixel;
  width: number;
  height: number;
  star: string;
  /** Milliseconds since 1970. */
  time: number;
  /** To solve sooner next time. */
  lens: Solution;
}

/** Null if the star isn't in the picture, so it can't be the one in the eyepiece. */
export function align(solution: Solution, star: CatalogEntry, time: number): Alignment | null {
  const pixel = inPicture(solution, targetPosition(star, new Date(time)));
  const { width, height } = solution.camera;
  return pixel && { pixel, width, height, star: star.id, time, lens: solution };
}

const TONIGHT_MS = 12 * 3600000;

/** Reads a saved alignment, if it is from tonight. */
export function readAlignment(text: string | null, now: number): Alignment | null {
  try {
    const a = JSON.parse(text ?? "null") as Alignment | null;
    const age = now - (a?.time ?? 0);
    const usable = a && age >= 0 && age < TONIGHT_MS && [a.pixel?.x, a.pixel?.y, a.width, a.height].every(Number.isFinite) && a.lens?.camera;
    return usable ? a : null;
  } catch {
    return null;
  }
}
