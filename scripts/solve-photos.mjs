// Runs star detection and the star solver on photo files, to try them on real skies.
// Usage: node scripts/solve-photos.mjs [options] photo.jpg ...
//   --size 1920    Shrinks the long side. 1920 imitates live video, and 0 keeps the photo as it is.
//   --dim 10       Imitates one live video frame with this many times less light: darkens the photo,
//                  adds noise of 2 brightness steps and rounds to 8 bits.
//   --zoom 1.8     For cropped or zoomed photos. See SolveOptions.
//   --find M45     Says where this object should be in the photo. Can be repeated.
//   --json out     Writes the detections and solutions.
// Needs ffmpeg. Reads nothing from the photo but its pixels, so no location.
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { runnerImport } from "vite";

const load = async (path) => (await runnerImport(fileURLToPath(new URL(`../src/${path}`, import.meta.url)))).module;
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { size: { type: "string", default: "1920" }, dim: { type: "string", default: "1" }, find: { type: "string", multiple: true, default: [] }, zoom: { type: "string", default: "1" }, json: { type: "string" } },
});
const [{ analyzeFrame, luminanceFrame }, { solveWithReport, prepareSolver }, { pixelToSky, skyToPixel }, { constellationAt, catalog, search }] =
  await Promise.all([load("camera/index.ts"), load("solver/index.ts"), load("geometry.ts"), load("sky/index.ts")]);
prepareSolver();

function decode(path, size) {
  const filter = size ? ["-vf", `scale=w='if(gt(iw,ih),min(iw,${size}),-2)':h='if(gt(iw,ih),-2,min(ih,${size}))':flags=area`] : [];
  // PPM states the size in its header, after ffmpeg has applied the photo's rotation.
  const { stdout, stderr, status } = spawnSync(
    "ffmpeg", ["-v", "error", "-i", path, ...filter, "-frames:v", "1", "-f", "image2pipe", "-c:v", "ppm", "-pix_fmt", "rgb24", "-"],
    { maxBuffer: 2 ** 30 },
  );
  if (status !== 0) throw new Error(String(stderr));
  const [header, width, height] = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(stdout.subarray(0, 40).toString("latin1"));
  return { width: Number(width), height: Number(height), rgb: stdout.subarray(header.length) };
}

const VIDEO_NOISE = 2 / 255 / 12.92;

function dim(frame, times) {
  let a = 1;
  const random = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = 0; i < frame.data.length; i++) {
    const noise = VIDEO_NOISE * Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
    const linear = Math.min(1, Math.max(0, frame.data[i] / times + noise));
    const code = Math.round(255 * (linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055)) / 255;
    frame.data[i] = code <= 0.04045 ? code / 12.92 : ((code + 0.055) / 1.055) ** 2.4;
  }
}

const results = [];
for (const path of positionals) {
  const { width, height, rgb } = decode(path, Number(values.size));
  const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let i = 0, p = 0; i < rgb.length; p += 4) for (let c = 0; c < 3; c++) rgba[p + c] = rgb[i++];
  const frame = luminanceFrame(rgba, width, height);
  if (Number(values.dim) > 1) dim(frame, Number(values.dim));
  const { stars } = analyzeFrame(frame);
  const started = performance.now();
  const { solution, log10FalseMatches, maxError } = solveWithReport(stars, width, height, { zoom: Number(values.zoom) });
  const ms = Math.round(performance.now() - started);
  const center = solution && pixelToSky(solution, { x: (width - 1) / 2, y: (height - 1) / 2 });
  const deg = (r) => (r * 180) / Math.PI;
  console.log(
    `${basename(path)}  ${width}x${height}  ${stars.length} stars  ` +
      (solution
        ? `SOLVED in ${ms} ms: ra ${deg(center.ra).toFixed(2)} dec ${deg(center.dec).toFixed(2)}, ${constellationAt(center).name}, ` +
          `${solution.matchedStars} matched, rms ${solution.rmsPx.toFixed(2)} px, focal ${(solution.camera.focalPx / Math.max(width, height)).toFixed(3)}, k1 ${solution.camera.k1.toFixed(3)}`
        : `no answer in ${ms} ms`) +
      `  (false matches 1e${log10FalseMatches.toFixed(0)}, error ${(deg(maxError) * 60).toFixed(1)}')`,
  );
  for (const query of solution ? values.find : []) {
    const [object] = search(catalog(), query, 1);
    const at = object?.position && skyToPixel(solution, object.position);
    console.log(`  ${query}: ${object ? object.title : "not found"}${at ? ` at pixel ${at.x.toFixed(0)}, ${at.y.toFixed(0)}` : ""}`);
  }
  results.push({ file: basename(path), width, height, ms, center: center && { ra: deg(center.ra), dec: deg(center.dec) }, solution, stars: stars.map(({ x, y, flux, snr }) => ({ x, y, flux, snr })) });
}
if (values.json) writeFileSync(values.json, JSON.stringify(results));
