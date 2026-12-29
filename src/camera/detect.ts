import type { DetectedStar, Frame } from "../types";

export interface Detection extends DetectedStar {
  /** Height of the best-fitting star profile, in the frame's units. */
  peak: number;
  /** Peak over the local noise of that same measurement. */
  snr: number;
  /** Full width at half maximum, pixels. Rough for faint stars. */
  fwhm: number;
}

export interface DetectOptions {
  /** Smallest accepted signal-to-noise ratio. */
  threshold?: number;
  /** Expected star radius (Gaussian sigma) in pixels. */
  psfSigma?: number;
  /** Ignore this many pixels along each edge. */
  border?: number;
  /** Noise is never taken to be lower than this. Guards against flat, clipped backgrounds. */
  noiseFloor?: number;
  maxStars?: number;
  /** Reused between calls to avoid reallocating large arrays. */
  scratch?: Scratch;
}

export interface Scratch {
  residual: Float32Array;
  filtered: Float32Array;
}

export interface DetectionReport {
  stars: Detection[];
  /** Typical noise of a star's peak, in the frame's units. */
  noise: number;
  background: number;
  /** Single-pixel spikes that were thrown out. */
  hotPixels: number;
}

export function createScratch(width: number, height: number): Scratch {
  return { residual: new Float32Array(width * height), filtered: new Float32Array(width * height) };
}

export function defaultPsfSigma(width: number, height: number): number {
  return Math.min(2, Math.max(1, 1.1 * Math.sqrt(Math.max(width, height) / 1920)));
}

/** Finds stars, brightest first. */
export function detectStars(frame: Frame, options: DetectOptions = {}): Detection[] {
  return analyzeFrame(frame, options).stars;
}

export function analyzeFrame(frame: Frame, options: DetectOptions = {}): DetectionReport {
  const { width, height } = frame;
  const threshold = options.threshold ?? 5;
  const sigma = options.psfSigma ?? defaultPsfSigma(width, height);
  const scratch = options.scratch ?? createScratch(width, height);
  const { residual, filtered } = scratch;
  const filter = filterFrame(frame, sigma, scratch, options.noiseFloor ?? 0);
  const { mesh, noise: noiseMap, background, typicalNoise: noise } = filter;

  const ringBase = Math.max(4, 3.2 * sigma);
  const rings = [ringBase, ringBase * 1.8, ringBase * 3];
  const margin = Math.max(options.border ?? 0, Math.ceil(ringBase) + 2);

  const peaks: { index: number; snr: number }[] = [];
  for (let j = 0; j <= mesh.ny; j++) {
    const y0 = Math.max(margin, Math.ceil((j - 0.5) * mesh.cellHeight));
    const y1 = Math.min(height - margin, Math.ceil((j + 0.5) * mesh.cellHeight));
    for (let i = 0; i <= mesh.nx; i++) {
      const x0 = Math.max(margin, Math.ceil((i - 0.5) * mesh.cellWidth));
      const x1 = Math.min(width - margin, Math.ceil((i + 0.5) * mesh.cellWidth));
      // The worst of the surrounding cells, so the rim of a tree isn't judged by the clear sky beside it.
      const local = Math.max(
        meshAt(mesh, noiseMap, i - 1, j - 1),
        meshAt(mesh, noiseMap, i, j - 1),
        meshAt(mesh, noiseMap, i - 1, j),
        meshAt(mesh, noiseMap, i, j),
      );
      const limit = Math.max(local * threshold, Number.MIN_VALUE);
      for (let y = y0; y < y1; y++) {
        for (let p = y * width + x0, end = y * width + x1; p < end; p++) {
          const v = filtered[p]!;
          if (v < limit) continue;
          if (
            v > filtered[p - 1]! && v >= filtered[p + 1]! &&
            v > filtered[p - width]! && v >= filtered[p + width]! &&
            v > filtered[p - width - 1]! && v > filtered[p - width + 1]! &&
            v >= filtered[p + width - 1]! && v >= filtered[p + width + 1]!
          ) {
            peaks.push({ index: p, snr: v / local });
          }
        }
      }
    }
  }
  peaks.sort((a, b) => filtered[b.index]! - filtered[a.index]!);

  const stars: Detection[] = [];
  const reaches: number[] = [];
  let hotPixels = 0;
  const maxStars = options.maxStars ?? 1000;
  for (const { index, snr } of peaks.slice(0, 5000)) {
    if (stars.length >= maxStars) break;
    const px = index % width;
    const py = (index - px) / width;
    if (stars.some((s, k) => Math.hypot(s.x - px, s.y - py) < reaches[k]!)) continue;
    if (isSpike(residual, width, index)) {
      hotPixels++;
      continue;
    }
    const peak = filtered[index]!;
    const reach = rings.find((r) => isIsolated(filtered, width, height, px, py, peak, r));
    if (reach === undefined) continue;
    const star = measure(residual, width, height, px, py, Math.max(1.3 * sigma, reach / 3));
    if (!star) continue;
    stars.push({ ...star, peak, snr });
    reaches.push(reach);
  }
  stars.sort((a, b) => b.flux - a.flux);
  return { stars, noise, background, hotPixels };
}

interface Mesh {
  nx: number;
  ny: number;
  cellWidth: number;
  cellHeight: number;
}

function meshAt(mesh: Mesh, values: Float32Array, i: number, j: number): number {
  const x = Math.min(mesh.nx - 1, Math.max(0, i));
  const y = Math.min(mesh.ny - 1, Math.max(0, j));
  return values[y * mesh.nx + x]!;
}

/**
 * Fills `scratch` with the background-subtracted frame and with the height of
 * the best-fitting star centered on each pixel. Noise is measured on the
 * latter, so blotchy, correlated noise from video processing is accounted for.
 */
export function filterFrame(
  frame: Frame,
  sigma: number,
  scratch: Scratch,
  noiseFloor = 0,
): { mesh: Mesh; noise: Float32Array; typicalNoise: number; background: number } {
  const { width, height, data } = frame;
  const { residual, filtered } = scratch;
  if (data.length !== width * height || residual.length !== data.length || filtered.length !== data.length) {
    throw new Error("Frame size doesn't match its data");
  }
  const cell = Math.max(24, Math.max(width, height) / 40);
  const nx = Math.max(1, Math.round(width / cell));
  const ny = Math.max(1, Math.round(height / cell));
  const mesh: Mesh = { nx, ny, cellWidth: width / nx, cellHeight: height / ny };

  const levels = new Float32Array(nx * ny);
  forEachCell(mesh, data, width, (sorted, k) => {
    levels[k] = sorted[sorted.length >> 1]!;
  });
  subtractBackground(data, width, height, mesh, levels, residual);
  matchedFilter(residual, width, height, sigma, filtered);

  const raw = new Float32Array(nx * ny);
  forEachCell(mesh, filtered, width, (sorted, k) => {
    const at = (q: number) => sorted[Math.floor(q * (sorted.length - 1))]!;
    // The upper tail matters most, and is the wider one when dark values are clipped.
    raw[k] = Math.max((at(0.84) - at(0.16)) / 2, (at(0.95) - at(0.5)) / 1.645, noiseFloor);
  });
  const noise = raw.map((own, k) => {
    const i = k % nx;
    const j = (k - i) / nx;
    const around: number[] = [];
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) around.push(meshAt(mesh, raw, i + di, j + dj));
    return Math.max(own, median(around));
  });
  return { mesh, noise, background: median(levels), typicalNoise: median(raw) };
}

function median(values: ArrayLike<number>): number {
  const sorted = Float64Array.from(values).sort();
  return sorted[sorted.length >> 1] ?? 0;
}

function forEachCell(
  mesh: Mesh,
  data: Float32Array,
  width: number,
  visit: (sorted: Float32Array, k: number) => void,
): void {
  const step = Math.max(1, Math.round(Math.min(mesh.cellWidth, mesh.cellHeight) / 24));
  const buffer = new Float32Array((Math.ceil(mesh.cellWidth / step) + 1) * (Math.ceil(mesh.cellHeight / step) + 1));
  for (let j = 0; j < mesh.ny; j++) {
    const y0 = Math.floor(j * mesh.cellHeight);
    const y1 = Math.floor((j + 1) * mesh.cellHeight);
    for (let i = 0; i < mesh.nx; i++) {
      const x0 = Math.floor(i * mesh.cellWidth);
      const x1 = Math.floor((i + 1) * mesh.cellWidth);
      let n = 0;
      for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) buffer[n++] = data[y * width + x]!;
      visit(buffer.subarray(0, n).sort(), j * mesh.nx + i);
    }
  }
}

function subtractBackground(
  data: Float32Array,
  width: number,
  height: number,
  mesh: Mesh,
  levels: Float32Array,
  out: Float32Array,
): void {
  const left = new Int32Array(width);
  const mix = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const u = Math.min(mesh.nx - 1, Math.max(0, (x + 0.5) / mesh.cellWidth - 0.5));
    left[x] = Math.min(Math.max(0, mesh.nx - 2), Math.floor(u));
    mix[x] = u - left[x]!;
  }
  const nodes = new Float32Array(mesh.nx + 1);
  for (let y = 0; y < height; y++) {
    const v = Math.min(mesh.ny - 1, Math.max(0, (y + 0.5) / mesh.cellHeight - 0.5));
    const j = Math.floor(v);
    for (let i = 0; i <= mesh.nx; i++) {
      const a = meshAt(mesh, levels, i, j);
      nodes[i] = a + (meshAt(mesh, levels, i, j + 1) - a) * (v - j);
    }
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const a = nodes[left[x]!]!;
      out[row + x] = data[row + x]! - a - (nodes[left[x]! + 1]! - a) * mix[x]!;
    }
  }
}

/** Least-squares height of a Gaussian star at every pixel. */
function matchedFilter(data: Float32Array, width: number, height: number, sigma: number, out: Float32Array): void {
  const radius = Math.ceil(2.5 * sigma);
  const kernel = Float32Array.from({ length: 2 * radius + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)));
  const power = kernel.reduce((sum, g) => sum + g * g, 0);
  for (let i = 0; i < kernel.length; i++) kernel[i]! /= power;

  const row = new Float32Array(width + 2 * radius);
  for (let y = 0; y < height; y++) {
    row.fill(0);
    for (let k = -radius; k <= radius; k++) {
      const g = kernel[k + radius]!;
      const from = Math.min(height - 1, Math.max(0, y + k)) * width;
      for (let x = 0; x < width; x++) row[x + radius]! += g * data[from + x]!;
    }
    row.fill(row[radius]!, 0, radius);
    row.fill(row[width + radius - 1]!, width + radius);
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let k = 0; k < kernel.length; k++) sum += kernel[k]! * row[x + k]!;
      out[y * width + x] = sum;
    }
  }
}

/** A lens spreads a star over its neighbors. A hot pixel stands alone. */
function isSpike(residual: Float32Array, width: number, index: number): boolean {
  let top = index;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const p = index + dy * width + dx;
      if (residual[p]! > residual[top]!) top = p;
    }
  }
  const sides = residual[top - 1]! + residual[top + 1]! + residual[top - width]! + residual[top + width]!;
  return sides / 4 < 0.12 * residual[top]!;
}

/** Looks at a circle around the peak. Edges, branches and wide glows are still bright there. */
function isIsolated(
  filtered: Float32Array,
  width: number,
  height: number,
  x: number,
  y: number,
  peak: number,
  radius: number,
): boolean {
  const bright: boolean[] = [];
  for (let k = 0; k < 16; k++) {
    const angle = (k * Math.PI) / 8;
    const sx = Math.min(width - 1, Math.max(0, Math.round(x + radius * Math.cos(angle))));
    const sy = Math.min(height - 1, Math.max(0, Math.round(y + radius * Math.sin(angle))));
    bright.push(filtered[sy * width + sx]! > 0.45 * peak);
  }
  if (bright.filter(Boolean).length > 4) return false;
  return !bright.some((b, k) => k < 8 && b && bright[k + 8]!);
}

/** Refines the position with a Gaussian-weighted centroid. */
function measure(
  residual: Float32Array,
  width: number,
  height: number,
  px: number,
  py: number,
  weightSigma: number,
): { x: number; y: number; flux: number; fwhm: number } | null {
  const radius = Math.ceil(2.5 * weightSigma);
  const x0 = Math.max(0, px - radius);
  const x1 = Math.min(width - 1, px + radius);
  const y0 = Math.max(0, py - radius);
  const y1 = Math.min(height - 1, py + radius);
  const k = 1 / (2 * weightSigma * weightSigma);
  let cx = px;
  let cy = py;
  let variance = 0;
  for (let pass = 0; pass < 8; pass++) {
    let sum = 0;
    let sx = 0;
    let sy = 0;
    let s2 = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        const dy = y - cy;
        const r2 = dx * dx + dy * dy;
        const v = residual[y * width + x]! * Math.exp(-r2 * k);
        sum += v;
        sx += v * dx;
        sy += v * dy;
        s2 += v * r2;
      }
    }
    if (!(sum > 0)) return null;
    cx += (1.5 * sx) / sum;
    cy += (1.5 * sy) / sum;
    variance = s2 / sum / 2;
    if (Math.hypot(cx - px, cy - py) > Math.max(1.5, weightSigma)) return null;
  }
  let flux = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= radius * radius) flux += residual[y * width + x]!;
    }
  }
  if (!(flux > 0)) return null;
  // Take the weighting back out of the measured width.
  const inverse = 1 / Math.max(variance, 0.05) - 1 / (weightSigma * weightSigma);
  const star = inverse > 0 ? Math.min(1 / inverse, 9 * weightSigma ** 2) : 9 * weightSigma ** 2;
  return { x: cx, y: cy, flux, fwhm: 2.355 * Math.sqrt(star) };
}
