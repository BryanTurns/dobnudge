import type { Mat3 } from "../types";
import { DEG, wrap } from "./math";
import { possibleHeadings } from "./sensors";

/** "guess" comes from a raised phone, where what Safari's heading means is not documented. */
export type NorthState = "none" | "guess" | "found";

export interface HeadingSample {
  /** Milliseconds, any origin. */
  time: number;
  /** Phone axes to earth axes with an arbitrary north. */
  pose: Mat3;
  /** Clockwise from true north, radians. */
  heading: number;
  /** Safari's estimate in radians. Negative means the heading is invalid. */
  accuracy: number | null;
  /** How fast the phone is turning, radians per second. The compass lags behind the gyro. */
  speed: number;
}

/** The screen must face up to within 60° for a heading to be believed. */
const FACE_UP = 0.5;
/** Up to 30° above the horizon a heading is still worth a first guess. */
const RAISED = -0.5;
const MAX_DISAGREEMENT = 8 * DEG;
const MAX_SPEED = 40 * DEG;
const JUMP = 45 * DEG;
const JUMP_CONFIRM_MS = 1000;
const SETTLE_MS = 4000;

/**
 * Finds the turn between the gyro's arbitrary north and true north.
 *
 * Safari's heading turns around by 180° somewhere above the horizon, so it only
 * counts while the screen faces up, where all definitions of heading agree. The
 * gyro carries the direction from there while the phone is raised.
 */
export class NorthTracker {
  state: NorthState = "none";
  /** Turn the gyro's earth axes by this much counterclockwise to get east, north, up. */
  yaw = 0;
  accuracy: number | null = null;
  /** When a believable heading last came in. */
  lastFound: number | null = null;
  private lastTime = 0;
  private weight = 0;
  private jump: { yaw: number; since: number } | null = null;

  add({ time, pose, heading, accuracy, speed }: HeadingSample): void {
    if (!Number.isFinite(heading) || (accuracy !== null && !(accuracy >= 0)) || speed > MAX_SPEED) return;
    const { untilted, topEdge } = possibleHeadings(pose);
    const faceUp = pose[8] > FACE_UP;
    if (faceUp && Math.abs(wrap(untilted - topEdge)) > MAX_DISAGREEMENT) return;
    if (!faceUp && (this.state === "found" || pose[8] < RAISED)) return;

    const yaw = wrap(untilted - heading);
    const elapsed = Math.min(200, Math.max(0, time - this.lastTime));
    this.lastTime = time;
    this.accuracy = accuracy;
    if (faceUp) this.lastFound = time;
    const state = faceUp ? "found" : "guess";
    if (this.state !== state) {
      this.state = state;
      this.restart(yaw);
      return;
    }

    const change = wrap(yaw - this.yaw);
    if (Math.abs(change) > JUMP) {
      // One wild reading is ignored. A lasting change is a compass that recalibrated itself.
      if (!this.jump || Math.abs(wrap(yaw - this.jump.yaw)) > JUMP / 2) this.jump = { yaw, since: time };
      else if (time - this.jump.since > JUMP_CONFIRM_MS) this.restart(yaw);
      return;
    }
    this.jump = null;
    // A plain average at first, then a slow one.
    this.weight = Math.min(SETTLE_MS, this.weight + elapsed);
    this.yaw = wrap(this.yaw + (change * elapsed) / Math.max(1, this.weight));
  }

  reset(): void {
    this.state = "none";
    this.yaw = this.weight = 0;
    this.accuracy = this.lastFound = this.jump = null;
  }

  private restart(yaw: number): void {
    this.yaw = yaw;
    this.weight = 0;
    this.jump = null;
  }
}
