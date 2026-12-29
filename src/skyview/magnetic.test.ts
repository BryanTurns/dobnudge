import { expect, it } from "vitest";
import { DEG } from "./math";
import { magneticDeclination } from "./magnetic";

// Year, height km, latitude, longitude, declination: from NOAA's WMM2025_TestValues.txt.
const CASES = [
  [2025, 28, 89, -121, -99.77],
  [2025, 48, 80, -96, -29.91],
  [2025, 54, 82, 87, 54.89],
  [2025, 65, 43, 93, 0.5],
  [2025, 51, -33, 109, -5.49],
  [2025, 39, -59, -8, -15.75],
  [2025, 3, -50, -103, 27.96],
  [2025, 94, -29, -110, 15.74],
  [2025, 66, 14, 143, -0.19],
  [2025, 18, 0, 21, 1.29],
  [2025.5, 6, -36, -137, 20.28],
  [2025.5, 63, 26, 81, 0.51],
] as const;

it("matches NOAA's test values", () => {
  for (const [year, height, lat, lon, expected] of CASES) {
    const when = new Date(Date.UTC(2000, 0, 1) + (year - 2000) * 365.25 * 86400000);
    const declination = magneticDeclination({ lat: lat * DEG, lon: lon * DEG }, when, height) / DEG;
    expect(Math.abs(declination - expected), `${lat}, ${lon}`).toBeLessThan(0.011);
  }
});
