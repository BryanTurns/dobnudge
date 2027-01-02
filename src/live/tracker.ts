/**
 * Keeps track of the camera's direction between star fixes. The stars give the
 * true direction about once a second while the scope stands still. The motion
 * sensors carry it on while it moves, when the stars are smeared.
 */
import { pixelToSky } from "../geometry";
import { carryAim } from "../sky";
import { multiply, rotationAngle, transpose } from "../skyview/math";
import { cameraFromPhone, earthFromPhone } from "../skyview/sensors";
import type { Mat3, Pixel, RaDec, Solution } from "../types";

const DEG = Math.PI / 180;
/** Alpha may start from another angle after a gap. */
const GAP_MS = 1500;
const KEEP_MS = 15000;
const MOVING_WINDOW_MS = 300;
/** Turning by this much within the window smears stars over more than a few pixels. */
const MOVING_ANGLE = 0.15 * DEG;

export interface Aim {
  position: RaDec;
  /** Milliseconds since the stars that the direction rests on. */
  age: number;
  /** How far the scope turned since then, in radians. Null without motion sensors. */
  moved: number | null;
}

interface Reading {
  time: number;
  pose: Mat3;
}

/** All times are milliseconds since 1970, because the sky's position depends on them. */
export class Tracker {
  private readings: Reading[] = [];
  private fix: { solution: Solution; time: number; pose: Mat3 | null } | null = null;

  /** Takes DeviceOrientationEvent angles, in degrees. */
  addReading(time: number, alpha: number, beta: number, gamma: number): void {
    const last = this.readings.at(-1);
    if (last && time - last.time > GAP_MS) this.restartSensors();
    this.readings.push({ time, pose: earthFromPhone(alpha, beta, gamma) });
    while (this.readings[0]!.time < time - KEEP_MS) this.readings.shift();
  }

  /** Call after the page was hidden. The last fix stays, but motion since then is unknown. */
  restartSensors(): void {
    this.readings = [];
    if (this.fix) this.fix.pose = null;
  }

  /** `time` is the middle of the frames that were solved. */
  addFix(solution: Solution, time: number): void {
    this.fix = { solution, time, pose: this.poseAt(time) };
  }

  /** For when the picture changes shape. */
  clearFix(): void {
    this.fix = null;
  }

  get solution(): Solution | null {
    return this.fix?.solution ?? null;
  }

  hasSensors(now: number): boolean {
    return this.latest(now) !== null;
  }

  moving(now: number): boolean {
    const last = this.latest(now);
    const before = this.readings.find((r) => r.time >= now - MOVING_WINDOW_MS);
    return !!last && !!before && rotationAngle(multiply(transpose(before.pose), last)) > MOVING_ANGLE;
  }

  /** Where the sky at `pixel` of the picture is now. `screenAngle` is `screen.orientation.angle`. */
  aim(pixel: Pixel, now: number, screenAngle: number): Aim | null {
    if (!this.fix) return null;
    const { solution, time, pose } = this.fix;
    const latest = this.latest(now);
    let { rotation } = solution;
    let moved: number | null = null;
    if (pose && latest) {
      const camera = cameraFromPhone(screenAngle);
      const turn = multiply(transpose(latest), pose);
      moved = rotationAngle(turn);
      rotation = multiply(camera, turn, transpose(camera), rotation);
    }
    const position = carryAim(pixelToSky({ ...solution, rotation }, pixel), new Date(time), new Date(now));
    return { position, age: now - time, moved };
  }

  private latest(now: number): Mat3 | null {
    const last = this.readings.at(-1);
    return last && now - last.time < GAP_MS ? last.pose : null;
  }

  private poseAt(time: number): Mat3 | null {
    let best: Reading | null = null;
    for (const r of this.readings) if (!best || Math.abs(r.time - time) < Math.abs(best.time - time)) best = r;
    return best && Math.abs(best.time - time) < 200 ? best.pose : null;
  }
}
