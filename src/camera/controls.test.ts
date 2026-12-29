import { describe, expect, it } from "vitest";
import {
  brightestRate, chooseLens, constraintsFor, describeCameraError, listControls, slowerRates, tookEffect, withoutIds,
} from "./controls";

describe("controls", () => {
  it("offers only what is reported with a usable range", () => {
    const reported = {
      zoom: { min: 1, max: 10 }, focusDistance: { min: 0.2 }, whiteBalanceMode: ["manual", "continuous"], focusMode: ["continuous"],
    };
    const kinds = Object.fromEntries(listControls(reported, { zoom: 1 }).map((c) => [c.name, c.kind]));
    expect(kinds).toMatchObject({
      zoom: "range", whiteBalanceMode: "choice", focusDistance: "unavailable", focusMode: "unavailable", exposureTime: "unavailable",
    });
    expect(listControls(null, {}).every((c) => c.kind === "unavailable")).toBe(true);
  });

  it("switches to manual along with a manual setting", () => {
    expect(constraintsFor("exposureTime", 5000, { exposureMode: ["manual", "continuous"] })).toEqual({
      exposureMode: { ideal: "manual" }, exposureTime: { ideal: 5000 },
    });
    expect(constraintsFor("zoom", 2, {})).toEqual({ zoom: { ideal: 2 } });
  });

  it("checks whether a setting took effect", () => {
    expect(tookEffect(5, 5.01)).toBe(true);
    expect(tookEffect(5, 30)).toBe(false);
    expect(tookEffect(5, undefined)).toBe(false);
    expect(tookEffect("manual", "continuous")).toBe(false);
  });

  it("prefers the 1x lens", () => {
    const labels = ["Front Camera", "Back Ultra Wide Camera", "Back Dual Wide Camera", "Back Camera"].map((label) => ({ label }));
    expect(chooseLens(labels)?.label).toBe("Back Camera");
    expect(chooseLens(labels.slice(0, 3))?.label).toBe("Back Dual Wide Camera");
    expect(chooseLens([{ label: "" }])).toBeNull();
  });

  it("keeps camera IDs out of saved data", () => {
    expect(withoutIds({ deviceId: "a", groupId: "b", width: 1 })).toEqual({ width: 1 });
  });

  it("only picks a slower rate when it is clearly brighter", () => {
    expect(slowerRates({ frameRate: { min: 1, max: 60 } }, 30)).toEqual([15, 5, 1]);
    expect(slowerRates({}, 30)).toEqual([]);
    expect(brightestRate([{ rate: 30, level: 0.01 }, { rate: 5, level: 0.0105 }])).toBe(30);
    expect(brightestRate([{ rate: 30, level: 0.01 }, { rate: 5, level: 0.03 }, { rate: 1, level: 0.031 }])).toBe(5);
  });

  it("explains a refused permission", () => {
    expect(describeCameraError({ name: "NotAllowedError" })).toMatch(/denied/);
    expect(describeCameraError({ name: "NotFoundError" })).toMatch(/No camera/);
  });
});
