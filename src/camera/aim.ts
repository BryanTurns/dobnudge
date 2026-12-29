/** What a solved picture shows, and how to get from it to a target. Nothing here touches the DOM. */
import { pixelToSky, separation, skyToPixel } from "../geometry";
import {
  carryAim, catalog, catalogPosition, constellationAt, pushDirections, pushInDegrees, search,
  type CatalogEntry, type Place,
} from "../sky";
import type { Pixel, RaDec, Solution } from "../types";

const DEG = Math.PI / 180;

export const middleOf = ({ camera }: Solution): Pixel => ({ x: (camera.width - 1) / 2, y: (camera.height - 1) / 2 });

/** The constellation in the middle of the picture. */
export const constellationIn = (solution: Solution) => constellationAt(pixelToSky(solution, middleOf(solution))).name;

/** Where it is in the picture, or null if it is outside. */
export function inPicture(solution: Solution, position: RaDec): Pixel | null {
  const pixel = skyToPixel(solution, position);
  const { width, height } = solution.camera;
  if (!pixel || pixel.x < 0 || pixel.y < 0 || pixel.x > width - 1 || pixel.y > height - 1) return null;
  // Far outside, the lens model can fold back into the picture.
  return separation(pixelToSky(solution, pixel), position) < 0.1 * DEG ? pixel : null;
}

export interface Landmark extends Pixel {
  label: string;
  kind: "star" | "deep-sky";
}

/** Bright named stars and Messier objects in the picture, to check a solution by eye. */
export function landmarks(solution: Solution, limit = 12): Landmark[] {
  const rank = (e: CatalogEntry) => e.magnitude! - (e.deepSky ? 2 : 0);
  return catalog()
    .filter((e) => e.magnitude !== null && (e.star ? e.magnitude <= 3 : /^M ?\d/.test(e.id) && e.magnitude <= 6.5))
    .sort((a, b) => rank(a) - rank(b))
    .flatMap((e): Landmark[] => {
      const pixel = inPicture(solution, e.position!);
      return pixel ? [{ ...pixel, label: e.id, kind: e.star ? "star" : "deep-sky" }] : [];
    })
    .slice(0, limit);
}

/** Never the Sun, and not the Moon, whose place depends on where you are. */
const TARGETS = catalog().filter((e) => !e.body || e.body.kind === "planet");

export const findTargets = (query: string, limit = 6): CatalogEntry[] => search(TARGETS, query, limit);

/** Planets look the same from everywhere on Earth, to within an arcminute. */
export const targetPosition = (target: CatalogEntry, when: Date) => catalogPosition(target, when, { lat: 0, lon: 0 });

const degrees = (value: number) => `${value.toFixed(value < 10 ? 1 : 0)}°`;

/**
 * Tells how to turn so that the target moves to the middle of the picture. The camera is taken to have
 * stood still since `taken`, while the sky moved on.
 */
export function describePush(solution: Solution, taken: Date, target: CatalogEntry, place: Place, now: Date): string {
  const aim = carryAim(pixelToSky(solution, middleOf(solution)), taken, now);
  const push = pushDirections(aim, targetPosition(target, now), place, now);
  if (push.belowHorizon) return `${target.id} is below the horizon right now.`;
  if (push.separation < 0.5 * DEG) return `${target.id} is in the middle now.`;
  const { turn, tilt } = pushInDegrees(push);
  const steps = `Turn ${turn.direction} ${degrees(turn.degrees)} and tilt ${tilt.direction} ${degrees(tilt.degrees)}.`;
  return push.nearZenith ? `${steps} It is almost straight up, so the turn is only rough.` : steps;
}
