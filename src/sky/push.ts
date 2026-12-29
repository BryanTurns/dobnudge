import { separation } from "../geometry";
import type { RaDec } from "../types";
import { horizonFrame, type AltAz, type Place } from "./horizon";

const DEG = Math.PI / 180;

/** Above this altitude a degree on the sky needs a turn of nearly 6° or more. */
export const NEAR_ZENITH = 80 * DEG;

export interface Push {
  /** Azimuth turn from -π to π. Positive is right: clockwise seen from above. */
  turn: number;
  /** Altitude change. Positive is up. */
  tilt: number;
  /** True angle between aim and target. Use this, not `turn`, to decide the target is reached. */
  separation: number;
  /**
   * Direction of the target from the aim, clockwise from up as seen when facing
   * the sky. On a bullseye the target sits at x = separation * sin(bearing) to
   * the right and y = separation * cos(bearing) up.
   */
  bearing: number;
  aim: AltAz;
  target: AltAz;
  /** The target has not risen. The directions still point to it. */
  belowHorizon: boolean;
  /**
   * Aim or target is above 80°. `turn` is then large and jumps about for tiny
   * aiming errors. Show the bullseye, or suggest waiting for the target to move.
   */
  nearZenith: boolean;
}

/** One turn of the Earth against the stars. */
const SIDEREAL_DAY_MS = 86164090.5;

/** Where a scope that nobody touched points at `to`, if it pointed at `aim` at `from`. */
export function carryAim(aim: RaDec, from: Date, to: Date): RaDec {
  // About the J2000 pole instead of today's, which is off by under 0.01° an hour.
  const ra = (aim.ra + (2 * Math.PI * (to.getTime() - from.getTime())) / SIDEREAL_DAY_MS) % (2 * Math.PI);
  return { ra: ra < 0 ? ra + 2 * Math.PI : ra, dec: aim.dec };
}

/** Which way to push the scope from its current aim to reach the target. */
export function pushDirections(aim: RaDec, target: RaDec, place: Place, when: Date): Push {
  const frame = horizonFrame(place, when);
  const from = frame(aim);
  const to = frame(target);
  let turn = (to.az - from.az) % (2 * Math.PI);
  if (turn > Math.PI) turn -= 2 * Math.PI;
  if (turn <= -Math.PI) turn += 2 * Math.PI;
  return {
    turn,
    tilt: to.alt - from.alt,
    separation: separation(aim, target),
    bearing: Math.atan2(
      Math.cos(to.alt) * Math.sin(turn),
      Math.cos(from.alt) * Math.sin(to.alt) - Math.sin(from.alt) * Math.cos(to.alt) * Math.cos(turn),
    ),
    aim: from,
    target: to,
    belowHorizon: to.alt < 0,
    nearZenith: Math.max(from.alt, to.alt) > NEAR_ZENITH,
  };
}

export interface PushInDegrees {
  turn: { direction: "left" | "right"; degrees: number };
  tilt: { direction: "up" | "down"; degrees: number };
}

/** The same push as directions and unsigned degrees, for display. */
export function pushInDegrees({ turn, tilt }: Pick<Push, "turn" | "tilt">): PushInDegrees {
  return {
    turn: { direction: turn < 0 ? "left" : "right", degrees: Math.abs(turn) / DEG },
    tilt: { direction: tilt < 0 ? "down" : "up", degrees: Math.abs(tilt) / DEG },
  };
}
