import { describe, expect, it } from "vitest";
import type { Mat3, Vec3 } from "../types";
import { phoneFromEarth } from "./alignment";
import { angleBetween, apply, DEG, IDENTITY, multiply, rotateZ, rotationAngle, rotationBetween, transpose, wrap } from "./math";
import { Pointing, type OrientationReading } from "./pointing";
import { earthAngles, earthVector } from "./projection";
import { cameraFromPhone, earthFromPhone, possibleHeadings, REAR } from "./sensors";

/** An iPhone with an arbitrary alpha zero and a compass error, held in a true pose. */
class FakePhone {
  time = 0;
  readonly pointing = new Pointing();
  constructor(
    public zero = 130,
    public compassError = 0,
    /** What Safari's heading means with the phone raised. Not known for sure, so test all of them. */
    public model: "measured" | "topEdge" | "noise" = "measured",
  ) {}

  hold(alpha: number, beta: number, gamma: number, ms = 500, from: [number, number, number] = [alpha, beta, gamma]) {
    const start = this.time;
    while (this.time < start + ms) {
      this.time += 1000 / 60;
      const t = Math.min(1, (this.time - start) / ms);
      const at = [alpha, beta, gamma].map((v, i) => from[i]! + t * (v - from[i]!)) as [number, number, number];
      this.pointing.add(this.reading(...at));
    }
    return this;
  }

  reading(alpha: number, beta: number, gamma: number): OrientationReading {
    const pose = earthFromPhone(alpha, beta, gamma);
    const { untilted, topEdge } = possibleHeadings(pose);
    let heading = this.model === "topEdge" ? topEdge : untilted;
    if (this.model === "measured" && pose[8] < -Math.SQRT1_2) heading += Math.PI;
    if (this.model === "noise" && pose[8] < 0.2) heading = (this.time * 7) % 6.28;
    const round = (v: number) => Math.round(v * 10) / 10;
    return {
      time: this.time,
      alpha: round((((alpha + this.zero) % 360) + 360) % 360),
      beta: round(beta),
      gamma: round(gamma),
      heading: heading / DEG + this.compassError,
      accuracy: 10,
    };
  }

  aim(screenAngle = 0) {
    const camera = this.pointing.cameraFromEarth(screenAngle)!;
    const { az, alt } = earthAngles(apply(transpose(camera), [0, 0, 1]));
    return { az: az / DEG, alt: alt / DEG };
  }
}

function expectAim({ az, alt }: { az: number; alt: number }, azimuth: number, altitude: number, tolerance = 0.3) {
  const angle = angleBetween(earthVector(az * DEG, alt * DEG), earthVector(azimuth * DEG, altitude * DEG)) / DEG;
  expect(angle, `aim ${az.toFixed(2)}, ${alt.toFixed(2)}`).toBeLessThan(tolerance);
}

describe("compass", () => {
  it("finds north from a phone held for reading, then keeps it when raised", () => {
    for (const model of ["measured", "topEdge", "noise"] as const) {
      const phone = new FakePhone(130, 0, model).hold(-60, 40, 0);
      expect(phone.pointing.state).toBe("compass");
      phone.hold(-60, 130, 0, 1500, [-60, 40, 0]).hold(-60, 130, 0, 3000);
      expectAim(phone.aim(), 60, 40);
    }
  });

  it("works in landscape", () => {
    // Reading pose with the top to the left, then raised to face north.
    const phone = new FakePhone().hold(90, 0, -40);
    phone.hold(90, 0, -89.9, 1000, [90, 0, -40]).hold(90, 0, -89.9, 500);
    expectAim(phone.aim(90), 0, 0);
  });

  it("only guesses when the phone starts out raised, and says nothing when it starts high", () => {
    const low = new FakePhone().hold(-60, 100, 0);
    expect(low.pointing.state).toBe("guess");
    expectAim(low.aim(), 60, 10);
    expect(new FakePhone().hold(-60, 150, 0).pointing.state).toBe("none");
  });

  it("ignores invalid headings and single wild ones, but follows a lasting change", () => {
    const phone = new FakePhone(130, 0);
    phone.pointing.add({ ...phone.reading(0, 30, 0), heading: 0, accuracy: -1 });
    expect(phone.pointing.state).toBe("none");
    phone.hold(0, 30, 0, 1000);
    const before = phone.pointing.north.yaw;
    phone.compassError = 120;
    phone.hold(0, 30, 0, 50);
    expect(phone.pointing.north.yaw).toBe(before);
    phone.hold(0, 30, 0, 3000);
    expect(wrap(phone.pointing.north.yaw - before) / DEG).toBeCloseTo(-120, 0);
  });

  it("starts over when the sensors were paused", () => {
    const phone = new FakePhone().hold(-60, 40, 0);
    phone.time += 5000;
    phone.zero = 10;
    phone.hold(-60, 40, 0, 200);
    expectAim(phone.aim(), 60, -50);
  });
});

describe("smoothing", () => {
  it("passes through the zenith without a jump, spin or flip", () => {
    const phone = new FakePhone().hold(0, 45, 0);
    let last = phone.pointing.cameraFromEarth(0)!;
    let largest = 0;
    let time = phone.time;
    // 60° per second, from the north horizon over the zenith to the south.
    for (let beta = 45; beta <= 260; beta++) {
      const wrapped = beta > 180 ? beta - 360 : beta;
      phone.time = time += 1000 / 60;
      phone.pointing.add(phone.reading(0, wrapped, 0));
      const now = phone.pointing.cameraFromEarth(0)!;
      largest = Math.max(largest, rotationAngle(multiply(now, transpose(last))) / DEG);
      last = now;
      const right = apply(transpose(now), [1, 0, 0]);
      expect(angleBetween(right, [1, 0, 0]) / DEG).toBeLessThan(0.5); // east stays on the right
    }
    expect(largest).toBeLessThan(2);
    phone.hold(0, -100, 0, 300);
    expectAim(phone.aim(), 180, 10);
  });

  it("does not turn when Safari's angles change branch near upright", () => {
    // The same pose written two ways: gamma passes ±90 as the phone rolls.
    const a = earthFromPhone(20, 80, 89.95);
    const b = earthFromPhone(200, 100, -89.95);
    expect(rotationAngle(multiply(a, transpose(b))) / DEG).toBeLessThan(0.2);
  });

  it("stays within 60 ms of a moving phone and calms a still one", () => {
    const phone = new FakePhone().hold(0, 40, 0);
    phone.hold(-90, 40, 0, 1500, [0, 40, 0]); // 60° per second
    const { az } = phone.aim();
    expect(wrap((az - 90) * DEG) / DEG).toBeGreaterThan(-60 * 0.06);
    phone.hold(-90, 40, 0, 500);
    const settled = phone.pointing.cameraFromEarth(0)!;
    let worst = 0;
    for (let i = 0; i < 120; i++) {
      phone.hold(-90 + (i % 2 ? 0.1 : -0.1), 40, 0, 16);
      worst = Math.max(worst, rotationAngle(multiply(phone.pointing.cameraFromEarth(0)!, transpose(settled))) / DEG);
    }
    expect(worst).toBeLessThan(0.08);
  });
});

describe("alignment", () => {
  const vega = earthVector(75 * DEG, 50 * DEG);

  it("on a star removes the compass error everywhere", () => {
    const phone = new FakePhone(130, 25).hold(-75, 40, 0).hold(-75, 140, 0, 1000, [-75, 40, 0]).hold(-75, 140, 0);
    expectAim(phone.aim(), 100, 50); // 25° off
    expect(phone.pointing.alignMark(phone.pointing.mark()!, vega)).toEqual({ ok: true });
    expect(phone.pointing.state).toBe("aligned");
    expectAim(phone.aim(), 75, 50, 0.1);
    phone.hold(-200, 100, 0, 2000, [-75, 140, 0]).hold(-200, 100, 0, 500);
    expectAim(phone.aim(), 200, 10);
  });

  it("uses the pose from before the tap", () => {
    const phone = new FakePhone().hold(-75, 40, 0).hold(-75, 140, 0, 1000, [-75, 40, 0]).hold(-75, 140, 0);
    phone.hold(-75, 143, 0, 100);
    expect(phone.pointing.markAltitude(phone.pointing.mark()!) / DEG).toBeCloseTo(50, 0);
  });

  it("absorbs a small tilt and refuses the wrong star", () => {
    const phone = new FakePhone(130, 25).hold(-75, 40, 0).hold(-75, 143, 0, 1000, [-75, 40, 0]).hold(-75, 143, 0);
    const mark = phone.pointing.mark()!;
    expect(phone.pointing.alignMark(mark, earthVector(1, 30 * DEG))).toEqual({ ok: false, reason: "altitude" });
    expect(phone.pointing.state).toBe("compass");
    phone.pointing.alignMark(mark, vega);
    expectAim(phone.aim(), 75, 50, 0.1);
  });

  it("refuses stars near the zenith", () => {
    const phone = new FakePhone().hold(0, 40, 0).hold(0, 170, 0, 1500, [0, 40, 0]).hold(0, 170, 0);
    expect(phone.pointing.alignMark(phone.pointing.mark()!, earthVector(0, 80 * DEG))).toEqual({ ok: false, reason: "too-high" });
  });

  it("keeps the learned compass error after a pause, but says so", () => {
    const phone = new FakePhone(130, 25).hold(-75, 40, 0).hold(-75, 140, 0, 1000, [-75, 40, 0]).hold(-75, 140, 0);
    const mark = phone.pointing.mark()!;
    phone.pointing.alignMark(mark, vega);
    phone.pointing.restart();
    phone.zero = 250;
    phone.hold(-10, 45, 0);
    expect(phone.pointing.state).toBe("stale");
    expectAim(phone.aim(), 10, -45, 0.5);
    expect(phone.pointing.alignMark(mark, vega)).toEqual({ ok: false, reason: "sensors-restarted" });
    phone.pointing.resetAlignment();
    expect(phone.pointing.state).toBe("compass");
  });

  it("by dragging puts the sky under the finger, in portrait and landscape", () => {
    for (const [angle, gamma, beta] of [[0, 0, 120], [90, -70, 5]] as const) {
      const phone = new FakePhone(130, 0).hold(40, beta, gamma, 500);
      const unit = (v: Vec3): Vec3 => v.map((x) => x / Math.hypot(...v)) as unknown as Vec3;
      const from = unit([0.1, 0.05, 1]);
      const to = unit([-0.2, 0.1, 1]);
      const target = apply(transpose(phone.pointing.cameraFromEarth(angle)!), from);
      // Dragging nowhere changes nothing.
      const before = phone.pointing.cameraFromEarth(angle)!;
      phone.pointing.alignDrag(target, from, angle);
      expect(rotationAngle(multiply(phone.pointing.cameraFromEarth(angle)!, transpose(before)))).toBeLessThan(1e-6);
      phone.pointing.alignDrag(target, to, angle);
      expect(angleBetween(apply(phone.pointing.cameraFromEarth(angle)!, target), to) / DEG).toBeLessThan(0.01);
    }
  });

  it("accepts a plate solve", () => {
    const phone = new FakePhone(130, 30).hold(-75, 40, 0).hold(-75, 130, 0, 1000, [-75, 40, 0]).hold(-75, 130, 0);
    // Any J2000 to earth rotation will do. The truth differs from the sensors by yaw and a 2° camera tilt.
    const earthFromSky: Mat3 = multiply(rotateZ(1.1), rotationBetween([0, 0, 1], [0.6, 0, 0.8]));
    const tilt = rotationBetween(REAR, apply(rotationBetween([1, 0, 0], [Math.cos(2 * DEG), 0, Math.sin(2 * DEG)]), REAR));
    const truth = multiply(cameraFromPhone(0), phoneFromEarth(earthFromPhone(-75, 130, 0), { yaw: 0, tilt }));
    phone.pointing.alignSolution(phone.pointing.mark()!, { rotation: multiply(truth, earthFromSky) }, earthFromSky, 0);
    const off = multiply(phone.pointing.cameraFromEarth(0)!, transpose(truth));
    expect(rotationAngle(off) / DEG).toBeLessThan(0.15);
    expect(rotationAngle(multiply(tilt, IDENTITY)) / DEG).toBeCloseTo(2, 6);
  });
});
