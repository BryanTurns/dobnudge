import { altitudeOf } from "./alignment";
import { DEG, wrap } from "./math";
import type { OrientationReading } from "./pointing";
import { earthFromPhone, possibleHeadings, REAR } from "./sensors";

const STEP = 15;

/** Collects what the sensors really do, since Safari's behavior can't be checked without a phone. */
export class SensorLog {
  readings = 0;
  last: OrientationReading | null = null;
  gaps = 0;
  private recent: number[] = [];
  /** By camera altitude: how far the compass was from the heading expected from the gyro. */
  private byAltitude = new Map<number, number>();

  add(reading: OrientationReading, northYaw: number | null): void {
    this.readings++;
    if (this.last && reading.time - this.last.time > 1000) this.gaps++;
    this.last = reading;
    this.recent.push(reading.time);
    while (this.recent[0]! < reading.time - 1000) this.recent.shift();
    if (northYaw === null || reading.heading === null || !((reading.accuracy ?? 0) >= 0)) return;
    const pose = earthFromPhone(reading.alpha, reading.beta, reading.gamma);
    const expected = possibleHeadings(pose).untilted - northYaw;
    const bin = Math.floor(altitudeOf(pose, REAR) / DEG / STEP) * STEP;
    this.byAltitude.set(bin, wrap(reading.heading * DEG - expected) / DEG);
  }

  /** Plain text without the location, or anything it could be worked out from. */
  lines(): string[] {
    const { last } = this;
    if (!last) return ["No orientation readings yet."];
    const degrees = (v: number | null) => (v === null ? "none" : `${v.toFixed(1)}°`);
    return [
      `Readings: ${this.readings}, ${this.recent.length} in the last second, ${this.gaps} gaps`,
      `alpha ${degrees(last.alpha)}, beta ${degrees(last.beta)}, gamma ${degrees(last.gamma)}`,
      `Compass error estimate: ${last.accuracy === null ? "none" : last.accuracy < 0 ? "invalid" : `±${last.accuracy.toFixed(0)}°`}`,
      "Compass minus gyro, by camera altitude:",
      ...(this.byAltitude.size
        ? [...this.byAltitude].sort((a, b) => a[0] - b[0]).map(([bin, v]) => `  ${bin}° to ${bin + STEP}°: ${Math.round(v) || 0}°`)
        : ["  nothing yet"]),
    ];
  }
}
