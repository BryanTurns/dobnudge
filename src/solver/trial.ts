/** Runs the solver on one synthetic image and measures the result. For tests and the benchmark. */
import { pixelToSky } from "../geometry";
import type { Mat3, Solution } from "../types";
import { truePixel, type Random, type TrueCamera } from "./synthetic";

/** Beyond this the solution points somewhere useless: the total pointing budget. */
export const WRONG_DEGREES = 0.6;

/** Pointing error in degrees at the center and at the worst corner. */
export function pointingError(solution: Solution, camera: TrueCamera): { center: number; corner: number } {
  const { width, height } = camera;
  const errorAt = (x: number, y: number) => {
    const back = truePixel(camera, pixelToSky(solution, { x, y }));
    if (!back) return 180;
    // At off-axis angle a, one pixel covers at most 1/focal and at least cos²(a)/focal. Take the larger.
    return (Math.atan(Math.hypot(back.x - x, back.y - y) / camera.focalPx) * 180) / Math.PI;
  };
  const corners = [0, width - 1].flatMap((x) => [0, height - 1].map((y) => errorAt(x, y)));
  return { center: errorAt((width - 1) / 2, (height - 1) / 2), corner: Math.max(...corners) };
}

/** The true rotation from J2000 to camera axes. */
export function trueRotation({ center: { ra, dec }, roll }: TrueCamera): Mat3 {
  const north = [-Math.sin(dec) * Math.cos(ra), -Math.sin(dec) * Math.sin(ra), Math.cos(dec)];
  const east = [-Math.sin(ra), Math.cos(ra), 0];
  const mix = (n: number, e: number) => north.map((v, i) => n * v + e * east[i]!);
  const right = mix(Math.sin(roll), -Math.cos(roll));
  const down = mix(-Math.cos(roll), -Math.sin(roll));
  const forward = [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
  return [...right, ...down, ...forward] as unknown as Mat3;
}

/** Turns a rotation by an angle about a random axis, like a sensor error. */
export function disturb(random: Random, m: Mat3, angle: number): Mat3 {
  const z = 2 * random() - 1;
  const spin = 2 * Math.PI * random();
  const axis = [Math.sqrt(1 - z * z) * Math.cos(spin), Math.sqrt(1 - z * z) * Math.sin(spin), z] as const;
  const turned = [0, 1, 2].map((c) => {
    const v = [m[c]!, m[3 + c]!, m[6 + c]!] as const;
    const along = (axis[0] * v[0] + axis[1] * v[1] + axis[2] * v[2]) * (1 - Math.cos(angle));
    const cross = [axis[1] * v[2] - axis[2] * v[1], axis[2] * v[0] - axis[0] * v[2], axis[0] * v[1] - axis[1] * v[0]];
    return v.map((x, i) => x * Math.cos(angle) + cross[i]! * Math.sin(angle) + axis[i]! * along);
  });
  return [0, 1, 2].flatMap((r) => turned.map((column) => column[r]!)) as unknown as Mat3;
}
