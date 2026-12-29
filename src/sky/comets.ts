import { MakeTime } from "astronomy-engine";
import { toRaDec } from "../geometry";
import type { RaDec, Vec3 } from "../types";
import { earthPosition, type Place } from "./horizon";

const DEG = Math.PI / 180;
/** Square root of the Sun's gravitational parameter, in AU^1.5 per day. */
const K = 0.01720209895;
const LIGHT_DAYS_PER_AU = 0.0057755183;
/** The J2000 obliquity that comet elements are referred to. */
const OBLIQUITY = (84381.448 / 3600) * DEG;

/**
 * Beyond this age, warn that comet positions may be off. Against JPL Horizons,
 * seven comets drifted by at most 0.7′ within 60 days of their epoch, and up to
 * 3.5′ within a year. A comet passing close to Earth can drift faster.
 */
export const COMET_ELEMENTS_STALE_DAYS = 60;

export interface Comet {
  /** Designation, such as "24P" or "C/2023 A3". */
  id: string;
  names: string[];
  /** Perihelion distance, in AU. */
  q: number;
  /** Eccentricity: below 1 elliptical, 1 parabolic, above 1 hyperbolic. */
  e: number;
  /** Inclination, ascending node and argument of perihelion on the J2000 ecliptic. */
  inclination: number;
  node: number;
  peri: number;
  /** Julian date of perihelion, terrestrial time. */
  perihelion: number;
  /** Julian date (terrestrial time) at which the elements are exact, or null if not published. */
  epoch: number | null;
  /** Total magnitude is H + 5 log10(earth distance) + 2.5 G log10(sun distance). */
  absoluteMagnitude: number | null;
  slope: number;
}

const field = (line: string, from: number, to: number) => line.slice(from - 1, to).trim();

function decimal(text: string): number {
  return /^-?\d*\.?\d+$/.test(text) ? Number(text) : NaN;
}

function julianDate(year: string, month: string, day: string): number {
  const [y, m, d] = [decimal(year), decimal(month), decimal(day)];
  if (!(m >= 1 && m <= 12 && d >= 1 && d < 32)) return NaN;
  const midnight = new Date(0);
  midnight.setUTCFullYear(y, m - 1, 1);
  return midnight.getTime() / 86400000 + 2440587.5 + d - 1;
}

/**
 * Parses the Minor Planet Center's CometEls.txt.
 * Format: https://www.minorplanetcenter.net/iau/info/CometOrbitFormat.html
 *
 * Unreadable lines are counted, not thrown. No comets at all means the text was
 * something else, such as an error page: keep the previous elements.
 */
export function parseComets(text: string): { comets: Comet[]; rejected: number } {
  const comets: Comet[] = [];
  let rejected = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const name = field(line, 103, 158);
    // "24P/Schaumasse", or "C/2023 A3 (Tsuchinshan-ATLAS)".
    const [, id = name, proper = ""] =
      /^(\d+[A-Z](?:-\w+)?)\/(.+)$/.exec(name) ?? /^(.+?) \((.+)\)$/.exec(name) ?? [];
    const epoch = julianDate(field(line, 82, 85), field(line, 86, 87), field(line, 88, 89));
    const magnitude = decimal(field(line, 92, 95));
    const slope = decimal(field(line, 97, 100));
    const comet: Comet = {
      id,
      // "C/2023 A3" is also found as "2023 A3".
      names: [proper, /^[A-Z]\/(.+)$/.exec(id)?.[1] ?? ""].filter(Boolean),
      perihelion: julianDate(field(line, 15, 18), field(line, 20, 21), field(line, 23, 29)),
      q: decimal(field(line, 31, 39)),
      e: decimal(field(line, 42, 49)),
      peri: decimal(field(line, 52, 59)) * DEG,
      node: decimal(field(line, 62, 69)) * DEG,
      inclination: decimal(field(line, 72, 79)) * DEG,
      epoch: Number.isNaN(epoch) ? null : epoch,
      absoluteMagnitude: Number.isNaN(magnitude) ? null : magnitude,
      slope: Number.isNaN(slope) ? 4 : slope,
    };
    const { perihelion, q, e, peri, node, inclination } = comet;
    const valid = name && q > 0 && e >= 0 && Number.isFinite(perihelion + peri + node + inclination);
    if (valid) comets.push(comet);
    else rejected++;
  }
  return { comets, rejected };
}

/** Stumpff functions c2 = (1 - cos √z) / z and c3 = (√z - sin √z) / √z³, for any sign of z. */
function stumpff(z: number): [number, number] {
  if (Math.abs(z) < 0.5) {
    // The closed forms lose digits here. Ten terms are exact to double precision.
    let c2 = 0;
    let c3 = 0;
    let term = 1 / 2;
    for (let k = 0; k < 10; k++) {
      c2 += term;
      c3 += term / (2 * k + 3);
      term *= -z / ((2 * k + 3) * (2 * k + 4));
    }
    return [c2, c3];
  }
  const s = Math.sqrt(Math.abs(z));
  return z > 0
    ? [(1 - Math.cos(s)) / z, (s - Math.sin(s)) / (s * z)]
    : [(1 - Math.cosh(s)) / z, (s - Math.sinh(s)) / (s * z)];
}

/**
 * Position in the orbit plane, in AU, with x toward perihelion. One universal
 * variable covers every eccentricity, so nothing goes wrong close to e = 1.
 */
function positionInOrbit(q: number, e: number, daysFromPerihelion: number): [number, number] {
  const alpha = (1 - e) / q;
  let days = daysFromPerihelion;
  if (alpha > 0) {
    const period = (2 * Math.PI) / (K * alpha ** 1.5);
    days -= period * Math.round(days / period);
  }
  const goal = K * Math.abs(days);
  // goal = q s + e s³ c3 rises steadily with s, so bracket the root, then use Newton inside it.
  const evaluate = (s: number) => {
    const [c2, c3] = stumpff(alpha * s * s);
    return { c2, c3, time: q * s + e * s ** 3 * c3, r: q + e * s * s * c2 };
  };
  let low = 0;
  let high = Math.sqrt(q);
  while (evaluate(high).time < goal) {
    low = high;
    high *= 2;
  }
  let s = (low + high) / 2;
  for (let i = 0; i < 100; i++) {
    const { time, r } = evaluate(s);
    if (time < goal) low = s;
    else high = s;
    let next = s + (goal - time) / r;
    if (!(next >= low && next <= high)) next = (low + high) / 2;
    const step = Math.abs(next - s);
    s = next;
    if (step <= 1e-14 * high) break;
  }
  const { c2, c3 } = evaluate(s);
  const y = Math.sqrt((1 + e) / q) * (q * s - (1 - e) * s ** 3 * c3);
  return [q - s * s * c2, days < 0 ? -y : y];
}

/** Position from the Sun in J2000 equatorial axes, in AU. */
function heliocentric(comet: Comet, jd: number): Vec3 {
  const [x, y] = positionInOrbit(comet.q, comet.e, jd - comet.perihelion);
  const [cw, sw] = [Math.cos(comet.peri), Math.sin(comet.peri)];
  const [cn, sn] = [Math.cos(comet.node), Math.sin(comet.node)];
  const [ci, si] = [Math.cos(comet.inclination), Math.sin(comet.inclination)];
  const [co, so] = [Math.cos(OBLIQUITY), Math.sin(OBLIQUITY)];
  const u = x * cw - y * sw;
  const v = x * sw + y * cw;
  const ex = u * cn - v * sn * ci;
  const ey = u * sn + v * cn * ci;
  const ez = v * si;
  return [ex, ey * co - ez * so, ey * so + ez * co];
}

export interface CometPosition {
  /** J2000 astrometric: corrected for light time, comparable with star catalogs. */
  position: RaDec;
  /** Predicted total magnitude. Often off by a magnitude or more. Null if not published. */
  magnitude: number | null;
  /** AU. */
  earthDistance: number;
  sunDistance: number;
}

/**
 * Where a comet appears. Pass `place` to include parallax, which reaches an
 * arcminute once a comet is within about 0.15 AU.
 */
export function cometPosition(comet: Comet, when: Date, place?: Place): CometPosition {
  const earth = earthPosition(when, place);
  const jd = terrestrialTime(when);
  let sun: Vec3 = [0, 0, 0];
  let line: Vec3 = [0, 0, 0];
  let earthDistance = 0;
  for (let i = 0; i < 4; i++) {
    sun = heliocentric(comet, jd - earthDistance * LIGHT_DAYS_PER_AU);
    line = [sun[0] - earth[0], sun[1] - earth[1], sun[2] - earth[2]];
    earthDistance = Math.hypot(...line);
  }
  const sunDistance = Math.hypot(...sun);
  const { absoluteMagnitude: h, slope } = comet;
  return {
    position: toRaDec(line),
    magnitude: h === null ? null : h + 5 * Math.log10(earthDistance) + 2.5 * slope * Math.log10(sunDistance),
    earthDistance,
    sunDistance,
  };
}

/** Julian date in terrestrial time. */
function terrestrialTime(when: Date): number {
  return MakeTime(when).tt + 2451545;
}

/**
 * Days between the elements' epoch and `when`, in either direction. Null if the
 * epoch is unknown. Errors grow with this: see `COMET_ELEMENTS_STALE_DAYS`.
 */
export function cometElementsAge(comet: Comet, when: Date): number | null {
  return comet.epoch === null ? null : Math.abs(terrestrialTime(when) - comet.epoch);
}
