import { describe, expect, it } from "vitest";
import type { Vec3 } from "../types";
import { apply, DEG, multiply, transpose } from "./math";
import { cameraFromPhone, earthFromPhone, possibleHeadings, REAR } from "./sensors";

const E: Vec3 = [1, 0, 0], N: Vec3 = [0, 1, 0], UP: Vec3 = [0, 0, 1];
const minus = ([x, y, z]: Vec3): Vec3 => [-x, -y, -z];
const between = ([a, b, c]: Vec3, [x, y, z]: Vec3): Vec3 => [(a + x) / Math.SQRT2, (b + y) / Math.SQRT2, (c + z) / Math.SQRT2];

function near(actual: Vec3, expected: Vec3) {
  actual.forEach((v, i) => expect(v).toBeCloseTo(expected[i]!, 9));
}

/** Where the camera looks, and which earth directions are right and up on the page. */
function look(alpha: number, beta: number, gamma: number, screenAngle = 0) {
  const earth = multiply(earthFromPhone(alpha, beta, gamma), transpose(cameraFromPhone(screenAngle)));
  return { out: apply(earth, [0, 0, 1]), right: apply(earth, [1, 0, 0]), up: apply(earth, [0, -1, 0]) };
}

function expectLook(actual: ReturnType<typeof look>, out: Vec3, right: Vec3, up: Vec3) {
  near(actual.out, out);
  near(actual.right, right);
  near(actual.up, up);
}

// The expected directions come from picturing the phone, not from the code.
describe("camera direction, with alpha measured from north", () => {
  it("flat on a table, top to the north: looks at the ground", () => {
    expectLook(look(0, 0, 0), minus(UP), E, N);
  });
  it("upright in portrait, facing each compass point", () => {
    expectLook(look(0, 90, 0), N, E, UP);
    expectLook(look(90, 90, 0), minus(E), N, UP); // alpha is counterclockwise: 90 is west
    expectLook(look(180, 90, 0), minus(N), minus(E), UP);
    expectLook(look(270, 90, 0), E, minus(N), UP);
  });
  it("portrait, leaned back 45° so that the camera looks up", () => {
    expectLook(look(0, 135, 0), between(N, UP), E, between(minus(N), UP));
  });
  it("overhead, screen down: looks at the zenith with north to the right side of the top", () => {
    expectLook(look(0, 180, 0), UP, E, minus(N));
  });
  it("landscape, top of the phone to the left, facing west and north", () => {
    // gamma = -90 stands the phone on its right edge, looking along its left.
    expectLook(look(0, 0, -90, 90), E, minus(N), UP);
    expectLook(look(90, 0, -90, 90), N, E, UP);
  });
  it("landscape, top of the phone to the right", () => {
    expectLook(look(0, 0, 90, 270), minus(E), N, UP);
  });
  it("upside down", () => {
    expectLook(look(0, -90, 0, 180), minus(N), minus(E), UP);
  });
});

it("camera axes are right-handed at every page angle", () => {
  for (const angle of [0, 90, 180, 270]) {
    const m = cameraFromPhone(angle);
    const det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
    expect(det).toBe(1);
  }
});

describe("possible headings", () => {
  it("agree for a phone lying flat or tipped toward the reader", () => {
    for (const beta of [0, 30, 60]) {
      const { untilted, topEdge } = possibleHeadings(earthFromPhone(-70, beta, 0));
      expect(untilted / DEG).toBeCloseTo(70, 6);
      expect(topEdge / DEG).toBeCloseTo(70, 6);
    }
  });
  it("disagree by half a turn once the camera is above the horizon", () => {
    const { untilted, topEdge } = possibleHeadings(earthFromPhone(-70, 120, 0));
    expect(untilted / DEG).toBeCloseTo(70, 6);
    expect(topEdge / DEG).toBeCloseTo(-110, 6);
  });
  it("match the measured formula: camera azimuth plus roll about the viewing axis", () => {
    // Camera level to the north, phone rolled 30°.
    const pose = multiply(earthFromPhone(0, 90, 0), earthFromPhone(30, 0, 0));
    near(apply(pose, REAR), N);
    expect(Math.abs(possibleHeadings(pose).untilted) / DEG).toBeCloseTo(30, 6);
  });
});
