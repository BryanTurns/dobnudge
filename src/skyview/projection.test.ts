import { describe, expect, it } from "vitest";
import { apply, DEG } from "./math";
import { dragLevel, earthAngles, earthVector, guideTo, levelCamera, projectView, unprojectView, viewScale, type View } from "./projection";

const view: View = { width: 400, height: 800, fov: 60 * DEG };

it("spans the field of view across the longer side", () => {
  const top = unprojectView(view, { x: 200, y: 0 });
  expect(Math.atan2(-top[1], top[2]) / DEG).toBeCloseTo(30, 9);
});

it("undoes itself", () => {
  for (const pixel of [{ x: 200, y: 400 }, { x: 3, y: 790 }, { x: 390, y: 20 }]) {
    const back = projectView(view, unprojectView(view, pixel))!;
    expect(back.x).toBeCloseTo(pixel.x, 9);
    expect(back.y).toBeCloseTo(pixel.y, 9);
  }
  expect(projectView(view, [0, 0, -1])).toBeNull();
});

it("shows higher things higher and eastern things to the right when facing north", () => {
  const camera = levelCamera(0, 20 * DEG);
  const at = (az: number, alt: number) => projectView(view, apply(camera, earthVector(az * DEG, alt * DEG)))!;
  expect(at(0, 20).x).toBeCloseTo(200, 9);
  expect(at(0, 20).y).toBeCloseTo(400, 9);
  expect(at(0, 30).y).toBeLessThan(400);
  expect(at(10, 20).x).toBeGreaterThan(200);
  expect(at(0, 21).y).toBeCloseTo(400 - viewScale(view) * DEG, 1);
});

it("keeps the sky under a dragging finger", () => {
  const start = { az: 100 * DEG, alt: 30 * DEG };
  const next = dragLevel(view, start, 12, 5);
  const sky = earthVector(start.az, start.alt);
  const now = projectView(view, apply(levelCamera(next.az, next.alt), sky))!;
  expect(now.x).toBeCloseTo(212, 0);
  expect(now.y).toBeCloseTo(405, 0);
});

it("converts angles both ways", () => {
  const { az, alt } = earthAngles(earthVector(300 * DEG, -20 * DEG));
  expect(az / DEG).toBeCloseTo(300, 9);
  expect(alt / DEG).toBeCloseTo(-20, 9);
});

describe("the arrow toward an object", () => {
  it("takes the short way, even to something behind", () => {
    const right = guideTo([1, 0, 0]);
    expect([right.x, right.y, right.angle]).toEqual([1, 0, Math.PI / 2]);
    const behindAndUp = guideTo([0, -0.1, -1]);
    expect(behindAndUp.y).toBe(-1);
    expect(behindAndUp.angle).toBeGreaterThan(3);
    expect(guideTo([0, 0, 1]).angle).toBe(0);
    expect(guideTo([0, 0, -1]).angle).toBe(Math.PI);
  });
});
