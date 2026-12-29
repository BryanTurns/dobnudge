import { toVector } from "../geometry";
import type { Vec3 } from "../types";
import { CONSTELLATION_DATA } from "./data/constellations";
import { angleBetween, DEG } from "./math";

export interface ConstellationFigure {
  /** IAU abbreviation, such as "Ori". */
  id: string;
  name: string;
  /** Pairs of J2000 directions. Each line appears once. */
  lines: readonly (readonly [Vec3, Vec3])[];
  /** Where to write the name. Serpens has two parts, so it has two. */
  anchors: readonly Vec3[];
}

let figures: readonly ConstellationFigure[] | undefined;

/** All 88 constellations. */
export function constellationFigures(): readonly ConstellationFigure[] {
  return (figures ??= CONSTELLATION_DATA.split("\n").map((row): ConstellationFigure => {
    const [id = "", name = "", ...paths] = row.split(";");
    const lines = new Map<string, readonly [Vec3, Vec3]>();
    const anchors: Vec3[] = [];
    for (const path of paths) {
      const points = path.split(" ");
      const vectors = points.map((point) => {
        const [ra = 0, dec = 0] = point.split(",").map(Number);
        return toVector({ ra: ra * DEG, dec: dec * DEG });
      });
      // The source retraces lines instead of lifting the pen.
      for (let i = 1; i < points.length; i++) {
        lines.set([points[i - 1]!, points[i]!].sort().join(" "), [vectors[i - 1]!, vectors[i]!]);
      }
      const middle = centroid([...new Map(points.map((point, i) => [point, vectors[i]!])).values()]);
      if (anchors.every((anchor) => angleBetween(anchor, middle) > 15 * DEG)) anchors.push(middle);
    }
    return { id, name, lines: [...lines.values()], anchors };
  }));
}

function centroid(vectors: readonly Vec3[]): Vec3 {
  const sum = [0, 1, 2].map((k) => vectors.reduce((total, v) => total + v[k]!, 0)) as [number, number, number];
  const n = Math.hypot(...sum);
  return [sum[0] / n, sum[1] / n, sum[2] / n];
}
