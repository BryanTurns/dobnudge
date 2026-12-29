import type { Mat3, Solution, Vec3 } from "../types";
import { alignRay, alignRotation, altitudeOf, MAX_ALIGN_ALTITUDE, MAX_TILT, phoneFromEarth, type Correction } from "./alignment";
import { apply, DEG, fromQuat, IDENTITY, multiply, quatAngle, slerp, toQuat, transpose, wrap, type Quat } from "./math";
import { NorthTracker } from "./north";
import { cameraFromPhone, earthFromPhone, REAR } from "./sensors";

export interface OrientationReading {
  /** Milliseconds, any origin that does not jump. */
  time: number;
  /** DeviceOrientationEvent angles in degrees. */
  alpha: number;
  beta: number;
  gamma: number;
  /** Degrees clockwise from true north, or null without a compass. */
  heading: number | null;
  /** Degrees. Negative means the heading is invalid. */
  accuracy: number | null;
}

/**
 * - "none": no idea which way is north.
 * - "guess", "compass": from the compass, so approximate.
 * - "aligned": corrected by hand or by a plate solve.
 * - "stale": was aligned, but the sensors restarted since, so the compass is in use again.
 */
export type PointingState = "none" | "guess" | "compass" | "aligned" | "stale";

/** What the phone's sensors said at one moment. */
export interface Mark {
  pose: Mat3;
  time: number;
  /** Changes when the gyro picks a new arbitrary north. */
  session: number;
}

export type AlignResult = { ok: true } | { ok: false; reason: "too-high" | "altitude" | "sensors-restarted" };

/** Safari sends 60 readings per second. A gap means it stopped, and alpha may start elsewhere. */
const GAP_MS = 1500;
const STILL_MS = 120;
/** Finger taps shake the phone, so a mark uses the pose from just before. */
const MARK_BACK_MS = 250;

/** Combines gyro, compass and alignment into the direction of the rear camera. */
export class Pointing {
  readonly north = new NorthTracker();
  /** Smoothed. Null until the first reading. */
  private pose: Quat | null = null;
  private raw: Quat | null = null;
  private time = 0;
  private speed = 0;
  private session = 0;
  private shownYaw: number | null = null;
  private history: { time: number; pose: Quat }[] = [];
  private alignment: (Correction & { session: number; time: number; compassError: number | null }) | null = null;

  add({ time, alpha, beta, gamma, heading, accuracy }: OrientationReading): void {
    if (![alpha, beta, gamma].every(Number.isFinite)) return;
    const matrix = earthFromPhone(alpha, beta, gamma);
    const raw = toQuat(matrix);
    if (this.raw && time - this.time > GAP_MS) this.restart();
    const elapsed = Math.max(1, time - this.time);
    if (this.raw && this.pose) {
      const speed = quatAngle(this.raw, raw) / (elapsed / 1000);
      this.speed += (speed - this.speed) * (1 - Math.exp(-elapsed / 100));
      // Steady when still, close behind when moving.
      const lag = STILL_MS / (1 + this.speed / (4 * DEG) + quatAngle(this.pose, raw) / (0.5 * DEG));
      this.pose = slerp(this.pose, raw, 1 - Math.exp(-elapsed / lag));
    } else {
      this.pose = raw;
    }
    this.raw = raw;
    this.time = time;
    this.history.push({ time, pose: this.pose });
    while (this.history[0]!.time < time - 1000) this.history.shift();
    if (heading !== null) {
      this.north.add({
        time,
        pose: matrix,
        heading: heading * DEG,
        accuracy: accuracy === null ? null : accuracy * DEG,
        speed: this.speed,
      });
      // Aligned before the compass was ready: learn its error now, for when the sensors restart.
      const a = this.alignment;
      if (a?.session === this.session && this.north.state === "found") a.compassError ??= wrap(a.yaw - this.north.yaw);
    }

    const target = this.correction().yaw;
    if (this.shownYaw === null) this.shownYaw = target;
    else this.shownYaw = wrap(this.shownYaw + wrap(target - this.shownYaw) * (1 - Math.exp(-elapsed / 250)));
  }

  /** Call when the page was hidden: alpha may come back with a different zero. */
  restart(): void {
    this.session++;
    this.north.reset();
    this.pose = this.raw = this.shownYaw = null;
    this.speed = 0;
    this.history = [];
  }

  get state(): PointingState {
    if (this.alignment?.session === this.session) return "aligned";
    if (this.north.state === "none") return "none";
    if (this.alignment?.compassError != null) return "stale";
    return this.north.state === "found" ? "compass" : "guess";
  }

  /** When the current alignment was made, in the time of the readings. */
  get alignedAt(): number | null {
    return this.state === "aligned" ? this.alignment!.time : null;
  }

  /** How far the compass now disagrees with the aligned gyro, beyond its error when aligned. */
  get driftSinceAligned(): number | null {
    const a = this.alignment;
    if (this.state !== "aligned" || a!.compassError === null || this.north.state !== "found") return null;
    return wrap(a!.yaw - a!.compassError - this.north.yaw);
  }

  /**
   * Earth axes (east, north, up) to camera axes. Multiply by the J2000 to earth
   * rotation for the rotation in src/types.ts. Null without readings.
   */
  cameraFromEarth(screenAngle: number): Mat3 | null {
    if (!this.pose) return null;
    const correction = { ...this.correction(), yaw: this.shownYaw ?? 0 };
    return multiply(cameraFromPhone(screenAngle), phoneFromEarth(fromQuat(this.pose), correction));
  }

  /** Remembers the pose from just before a tap, to align on it later. */
  mark(): Mark | null {
    const last = this.history.at(-1);
    if (!last) return null;
    const steady = this.history.filter((h) => h.time <= last.time - MARK_BACK_MS).at(-1) ?? this.history[0]!;
    return { pose: fromQuat(steady.pose), time: steady.time, session: this.session };
  }

  /** How high the rear camera pointed at a mark. This needs no compass. */
  markAltitude(mark: Mark): number {
    return altitudeOf(mark.pose, REAR);
  }

  /** Aligns on a direction in earth axes that was straight behind the phone at `mark`. */
  alignMark(mark: Mark, target: Vec3): AlignResult {
    if (mark.session !== this.session) return { ok: false, reason: "sensors-restarted" };
    const altitude = Math.asin(target[2]);
    if (Math.abs(altitude - this.markAltitude(mark)) > MAX_TILT) return { ok: false, reason: "altitude" };
    if (Math.max(altitude, this.markAltitude(mark)) > MAX_ALIGN_ALTITUDE) return { ok: false, reason: "too-high" };
    this.setAlignment(alignRay(mark.pose, target, REAR, { yaw: 0, tilt: IDENTITY }));
    return { ok: true };
  }

  /** Moves the sky so that a direction in earth axes appears along `ray` in camera axes. */
  alignDrag(target: Vec3, ray: Vec3, screenAngle: number): void {
    if (!this.pose) return;
    const inPhone = apply(transpose(cameraFromPhone(screenAngle)), ray);
    this.setAlignment(alignRay(fromQuat(this.pose), target, inPhone, this.correction()));
  }

  /**
   * Aligns on a plate solve of a frame taken at `mark`. The frame must be the
   * right way up for a page at `screenAngle`. `earthFromSky` takes J2000 to east,
   * north, up at that moment.
   */
  alignSolution(mark: Mark, { rotation }: Pick<Solution, "rotation">, earthFromSky: Mat3, screenAngle: number): AlignResult {
    if (mark.session !== this.session) return { ok: false, reason: "sensors-restarted" };
    const phoneFromSky = multiply(transpose(cameraFromPhone(screenAngle)), rotation);
    this.setAlignment(alignRotation(mark.pose, multiply(phoneFromSky, transpose(earthFromSky))));
    return { ok: true };
  }

  resetAlignment(): void {
    this.alignment = null;
  }

  private setAlignment(correction: Correction): void {
    const compassError = this.north.state === "none" ? null : wrap(correction.yaw - this.north.yaw);
    this.alignment = { ...correction, session: this.session, time: this.time, compassError };
    this.shownYaw = correction.yaw;
  }

  private correction(): Correction {
    const a = this.alignment;
    if (!a) return { yaw: this.north.yaw, tilt: IDENTITY };
    if (a.session === this.session) return a;
    return { yaw: wrap(this.north.yaw + (a.compassError ?? 0)), tilt: a.tilt };
  }
}
