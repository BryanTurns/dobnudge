import { Body, HelioVector, Observer, ObserverVector, Refraction, Rotation_EQJ_HOR } from "astronomy-engine";
import { toRaDec, toVector } from "../geometry";
import type { RaDec, Vec3 } from "../types";

const DEG = Math.PI / 180;

/** Where the telescope is. East longitude is positive. */
export interface Place {
  lat: number;
  lon: number;
}

/** Azimuth is clockwise from north seen from above: 0 is north, 90° is east. */
export interface AltAz {
  alt: number;
  az: number;
}

export interface HorizonOptions {
  /** Raise altitudes by standard atmospheric refraction. Default true. */
  refraction?: boolean;
}

export const toObserver = (place: Place) => new Observer(place.lat / DEG, place.lon / DEG, 0);

/**
 * Prepares the J2000 to alt/az conversion for one place and moment, to reuse
 * over many targets.
 *
 * Includes precession, nutation and refraction (1010 hPa, 10 °C). Leaves out
 * annual aberration (under 21″): a solved aim is relative to catalog stars that
 * shift together with the target, so it cancels. Also leaves out polar motion
 * and UT1-UTC (under 14″), which shift aim and target alike.
 */
export function horizonFrame(place: Place, when: Date, { refraction = true }: HorizonOptions = {}) {
  const { rot } = Rotation_EQJ_HOR(when, toObserver(place));
  // Astronomy Engine's horizontal axes are north, west, zenith; rot is indexed [source][result].
  const axis = (v: Vec3, k: 0 | 1 | 2) => rot[0]![k]! * v[0] + rot[1]![k]! * v[1] + rot[2]![k]! * v[2];
  return (target: RaDec): AltAz => {
    const v = toVector(target);
    const { ra: az, dec: alt } = toRaDec([axis(v, 0), -axis(v, 1), axis(v, 2)]);
    return { az, alt: refraction ? alt + Refraction("normal", alt / DEG) * DEG : alt };
  };
}

/** Altitude and azimuth of a J2000 direction. See `horizonFrame`. */
export function toAltAz(target: RaDec, place: Place, when: Date, options?: HorizonOptions): AltAz {
  return horizonFrame(place, when, options)(target);
}

/** Earth's center, or the given place on its surface, from the Sun in J2000 equatorial axes, in AU. */
export function earthPosition(when: Date, place?: Place): Vec3 {
  const { x, y, z } = HelioVector(Body.Earth, when);
  if (!place) return [x, y, z];
  const site = ObserverVector(when, toObserver(place), false);
  return [x + site.x, y + site.y, z + site.z];
}

/** Altitude of the Sun's center, without refraction. Astronomical darkness is below -18°. */
export function sunAltitude(place: Place, when: Date): number {
  const [x, y, z] = earthPosition(when, place);
  return toAltAz(toRaDec([-x, -y, -z]), place, when, { refraction: false }).alt;
}
