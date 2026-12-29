import { WMM } from "./data/wmm2025";
import { DEG } from "./math";

const A = 6378.137;
const B = 6356.7523142;
const REFERENCE = 6371.2;

/**
 * Angle from true north to magnetic north, east positive, in radians. Uses the
 * World Magnetic Model, whose stated error is under 1° away from the magnetic
 * poles. Safari's compass heading is relative to magnetic north.
 */
export function magneticDeclination({ lat, lon }: { lat: number; lon: number }, when: Date, heightKm = 0): number {
  const year = 2000 + (when.getTime() - Date.UTC(2000, 0, 1)) / (365.25 * 86400000);
  const t = Math.max(0, Math.min(7, year - 2025));

  // Geodetic latitude to geocentric.
  const clamped = Math.max(-89.99 * DEG, Math.min(89.99 * DEG, lat));
  const n = (A * A) / Math.hypot(A * Math.cos(clamped), B * Math.sin(clamped));
  const p = (n + heightKm) * Math.cos(clamped);
  const z = ((B * B * n) / (A * A) + heightKm) * Math.sin(clamped);
  const r = Math.hypot(p, z);
  const sin = p / r; // of colatitude
  const cos = z / r;

  // Schmidt semi-normalized Legendre functions and their derivatives by colatitude.
  const P: number[][] = [[1]];
  const D: number[][] = [[0]];
  for (let i = 1; i <= 12; i++) {
    P[i] = [];
    D[i] = [];
    for (let m = 0; m <= i; m++) {
      if (m === i) {
        const k = i === 1 ? 1 : Math.sqrt(1 - 1 / (2 * i));
        P[i]![m] = k * sin * P[i - 1]![m - 1]!;
        D[i]![m] = k * (cos * P[i - 1]![m - 1]! + sin * D[i - 1]![m - 1]!);
      } else {
        const k = Math.sqrt(i * i - m * m);
        const l = Math.sqrt((i - 1) ** 2 - m * m);
        const before = i - 2 >= m ? P[i - 2]![m]! : 0;
        const beforeD = i - 2 >= m ? D[i - 2]![m]! : 0;
        P[i]![m] = ((2 * i - 1) * cos * P[i - 1]![m]! - l * before) / k;
        D[i]![m] = ((2 * i - 1) * (cos * D[i - 1]![m]! - sin * P[i - 1]![m]!) - l * beforeD) / k;
      }
    }
  }

  let north = 0;
  let east = 0;
  let down = 0;
  for (const [i, m, g0, h0, gRate, hRate] of WMM) {
    const scale = (REFERENCE / r) ** (i + 2);
    const g = g0 + t * gRate;
    const h = h0 + t * hRate;
    const c = Math.cos(m * lon);
    const s = Math.sin(m * lon);
    north += scale * (g * c + h * s) * D[i]![m]!;
    east += (scale * m * (g * s - h * c) * P[i]![m]!) / sin;
    down -= scale * (i + 1) * (g * c + h * s) * P[i]![m]!;
  }
  // Turn north and down from geocentric to geodetic.
  const tilt = Math.atan2(z, p) - clamped;
  return Math.atan2(east, north * Math.cos(tilt) - down * Math.sin(tilt));
}
