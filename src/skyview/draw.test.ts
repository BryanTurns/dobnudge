import { describe, expect, it } from "vitest";
import { deepSkyLimit, pick, starLimit, type DrawnObject } from "./draw";
import { placeLabels, type LabelRequest } from "./labels";
import { DEG } from "./math";
import { SensorLog } from "./sensor-log";

const label = (key: string, x: number, y: number, priority: number): LabelRequest => ({
  key, text: key, x, y, gap: 6, width: 60, height: 14, priority,
});

describe("labels", () => {
  it("never overlap or leave the screen, and stay under the limit", () => {
    const requests = Array.from({ length: 300 }, (_, i) => label(`s${i}`, (i * 97) % 400, (i * 57) % 700, i % 7));
    const placed = placeLabels(requests, { width: 400, height: 700 }, 20);
    expect(placed.length).toBe(20);
    placed.forEach((a, i) => {
      expect(a.left).toBeGreaterThanOrEqual(0);
      expect(a.left + a.width).toBeLessThanOrEqual(400);
      for (const b of placed.slice(i + 1)) {
        expect(Math.abs(a.middle - b.middle) >= 14 || a.left > b.left + b.width || b.left > a.left + a.width).toBe(true);
      }
    });
  });
  it("prefer the important one, and keep what was there on a near tie", () => {
    const one = label("one", 100, 100, 1);
    const two = { ...label("two", 100, 100, 1.3), centered: true };
    const screen = { width: 170, height: 115 };
    expect(placeLabels([two, one], screen, 1).map((l) => l.key)).toEqual(["one"]);
    expect(placeLabels([two, one], screen, 1, new Set(["two"])).map((l) => l.key)).toEqual(["two"]);
  });
});

describe("picking", () => {
  const at = (id: string, x: number, magnitude: number, kind: "star" | "deep-sky" = "star"): DrawnObject => ({
    object: { id, label: id, title: id, kind, type: kind, magnitude, vector: [0, 0, 1] },
    x,
    y: 0,
  });
  it("takes the bright star over a faint one slightly nearer, but not over one right there", () => {
    expect(pick([at("faint", 10, 5), at("bright", 20, 0)], 0, 0, 40)?.object.id).toBe("bright");
    expect(pick([at("faint", 0, 4), at("bright", 39, 0)], 0, 0, 40)?.object.id).toBe("faint");
  });
  it("finds nothing outside the radius", () => {
    expect(pick([at("far", 50, 0)], 0, 0, 40)).toBeNull();
  });
});

it("shows fainter objects when zoomed in", () => {
  expect(starLimit(20 * DEG)).toBeGreaterThan(starLimit(60 * DEG));
  expect(deepSkyLimit(20 * DEG)).toBeGreaterThan(deepSkyLimit(100 * DEG));
});

it("the sensor report shows a heading that turns around, by altitude", () => {
  const log = new SensorLog();
  const add = (time: number, beta: number, heading: number, accuracy = 10) =>
    log.add({ time, alpha: 0, beta, gamma: 0, heading, accuracy }, 0);
  add(0, 100, 0);
  add(16, 150, 180);
  add(32, 20, 90, -1); // Invalid, so left out.
  const text = log.lines().join("\n");
  expect(text).toContain("0° to 15°: 0°");
  expect(text).toMatch(/60° to 75°: -?180°/);
  expect(text).not.toContain("-75°");
});
