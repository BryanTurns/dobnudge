import type { Frame } from "../types";

/** One 8-bit step just above black, in the linear scale used here (white = 1). */
export const BLACK_STEP = 1 / 255 / 12.92;

/** sRGB decoding. The phone's own tone curve is unknown, so this is only near-linear. */
const LINEAR = Float32Array.from({ length: 256 }, (_, code) => {
  const v = code / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});
const RED = LINEAR.map((v) => v * 0.2126);
const GREEN = LINEAR.map((v) => v * 0.7152);
const BLUE = LINEAR.map((v) => v * 0.0722);

/** Adds one RGBA image's linear luminance to `sum`. */
export function addLuminance(rgba: Uint8ClampedArray, sum: Float32Array): void {
  if (rgba.length !== sum.length * 4) throw new Error("Image and sum differ in size");
  for (let i = 0, p = 0; i < sum.length; i++, p += 4) {
    sum[i]! += RED[rgba[p]!]! + GREEN[rgba[p + 1]!]! + BLUE[rgba[p + 2]!]!;
  }
}

export function luminanceFrame(rgba: Uint8ClampedArray, width: number, height: number): Frame {
  const data = new Float32Array(width * height);
  addLuminance(rgba, data);
  return { width, height, data };
}

/** Evidence about what the 8-bit video throws away. Levels are 8-bit codes, 0 to 255. */
export interface LevelStats {
  frames: number;
  /** Share of pixels that are exactly black in all three channels. */
  blackFraction: number;
  medianCode: number;
  p95Code: number;
  /** Random change from one frame to the next, in codes. */
  temporalNoise: number;
  /** Frames whose sampled pixels were all identical to the previous frame's. */
  identicalFrames: number;
}

/** Collects LevelStats from a sparse sample of each frame. */
export class LevelMeter {
  private readonly histogram = new Float64Array(256);
  private previous: Float32Array | null = null;
  private frames = 0;
  private samples = 0;
  private black = 0;
  private squaredChange = 0;
  private compared = 0;
  private identical = 0;

  add(rgba: Uint8ClampedArray, width: number, height: number): void {
    const step = Math.max(1, Math.round(Math.sqrt((width * height) / 60000)));
    const nx = Math.ceil(width / step);
    const ny = Math.ceil(height / step);
    const current = new Float32Array(nx * ny);
    let k = 0;
    let change = 0;
    for (let y = 0; y < height; y += step) {
      for (let x = 0; x < width; x += step, k++) {
        const p = (y * width + x) * 4;
        const r = rgba[p]!;
        const g = rgba[p + 1]!;
        const b = rgba[p + 2]!;
        const code = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (r + g + b === 0) this.black++;
        this.histogram[Math.round(code)]!++;
        current[k] = code;
        if (this.previous) change += (current[k]! - this.previous[k]!) ** 2;
      }
    }
    if (this.previous) {
      this.squaredChange += change;
      this.compared += k;
      if (change === 0) this.identical++;
    }
    this.samples += k;
    this.frames++;
    this.previous = current;
  }

  stats(): LevelStats {
    return {
      frames: this.frames,
      blackFraction: this.samples ? this.black / this.samples : 0,
      medianCode: this.percentile(0.5),
      p95Code: this.percentile(0.95),
      temporalNoise: this.compared ? Math.sqrt(this.squaredChange / this.compared / 2) : 0,
      identicalFrames: this.identical,
    };
  }

  private percentile(q: number): number {
    let seen = 0;
    for (let code = 0; code < 256; code++) {
      seen += this.histogram[code]!;
      if (seen > q * this.samples) return code;
    }
    return 0;
  }
}

/** Maps a frame to 8 bits. Undo with x = black + soft * sinh(code / 255 * asinh((white - black) / soft)). */
export interface Stretch {
  black: number;
  white: number;
  soft: number;
}

export function stretchFrame(frame: Frame, scale = 1): { gray: Uint8ClampedArray<ArrayBuffer>; stretch: Stretch } {
  const { data } = frame;
  const step = Math.max(1, Math.floor(data.length / 50000)) | 1;
  const sample = new Float32Array(Math.ceil(data.length / step));
  for (let i = 0, k = 0; i < data.length; i += step, k++) sample[k] = data[i]! * scale;
  sample.sort();
  const at = (q: number) => sample[Math.floor(q * (sample.length - 1))]!;
  const black = at(0.005);
  const soft = Math.max((at(0.84) - at(0.16)) * 1.5, BLACK_STEP / 2);
  let white = black + soft * 10;
  for (let i = 0; i < data.length; i++) if (data[i]! * scale > white) white = data[i]! * scale;
  const gain = 255 / Math.asinh((white - black) / soft);
  const gray = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i++) {
    gray[i] = Math.asinh(Math.max(0, data[i]! * scale - black) / soft) * gain;
  }
  return { gray, stretch: { black, white, soft } };
}
