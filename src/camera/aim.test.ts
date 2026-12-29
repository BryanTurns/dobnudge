import { describe, expect, it } from "vitest";
import { pixelToSky, separation, toRaDec } from "../geometry";
import { constellationAt, toAltAz } from "../sky";
import { apply, DEG, multiply, transpose } from "../skyview/math";
import { levelCamera } from "../skyview/projection";
import { earthFromSky } from "../skyview/sky-data";
import type { Solution } from "../types";
import { constellationIn, describePush, findTargets, inPicture, landmarks, middleOf, targetPosition } from "./aim";

const place = { lat: 40 * DEG, lon: 0 };
const taken = new Date("2027-01-15T22:00:00Z");
const camera = { width: 1920, height: 1080, focalPx: 1550, k1: 0.02 };

/** A level camera at this direction from north, in radians. */
const looking = (az: number, alt: number, when = taken): Solution => ({
  camera, rotation: multiply(levelCamera(az, alt), earthFromSky(place, when)), matchedStars: 20, rmsPx: 0.5,
});
const target = (name: string) => findTargets(name, 1)[0]!;
const towards = (name: string, dAz = 0, dAlt = 0) => {
  const { az, alt } = toAltAz(targetPosition(target(name), taken), place, taken, { refraction: false });
  return looking(az + dAz * DEG, alt + dAlt * DEG);
};

describe("a solved picture", () => {
  const orion = towards("M42", 5, 5);
  it("names the constellation and its landmarks", () => {
    expect(constellationIn(orion)).toBe("Orion");
    expect(landmarks(orion).map((l) => l.label)).toEqual(expect.arrayContaining(["Rigel", "Betelgeuse", "M42"]));
  });
  it("places every landmark inside the picture, and nothing from behind the camera", () => {
    for (const { x, y } of landmarks(orion)) {
      expect(x >= 0 && x < 1920 && y >= 0 && y < 1080).toBe(true);
    }
    const behind = toRaDec(apply(transpose(orion.rotation), [0.1, 0, -1]));
    expect(inPicture(orion, behind)).toBeNull();
    expect(inPicture(orion, targetPosition(target("M13"), taken))).toBeNull();
  });
});

describe("push directions", () => {
  it("say which way the target is", () => {
    expect(describePush(towards("M42", -10, 4), taken, target("M42"), place, taken)).toMatch(/^Turn right (9\.\d|10\.0)° and tilt down (3\.9|4\.0)°\.$/);
    expect(describePush(towards("M42"), taken, target("M42"), place, taken)).toContain("in the middle");
    expect(describePush(towards("M42"), taken, target("Acrux"), place, taken)).toContain("below the horizon");
  });
  it("allow for the sky moving while the camera stands still", () => {
    const later = new Date(taken.getTime() + 20 * 60000);
    const solution = towards("M42");
    expect(describePush(solution, taken, target("M42"), place, later)).toMatch(/^Turn right/);
    const now = pixelToSky(looking(1, 0.7, later), middleOf(solution));
    const then = pixelToSky(looking(1, 0.7), middleOf(solution));
    expect(separation(now, then)).toBeGreaterThan(3 * DEG);
  });
});

it("never offers the Sun as a target", () => {
  expect(findTargets("sun").some((t) => t.id === "Sun")).toBe(false);
  expect(findTargets("Saturn")[0]!.id).toBe("Saturn");
  expect(constellationAt(targetPosition(target("Pleiades"), taken)).name).toBe("Taurus");
});
