// Measures the star solver on synthetic images, on all but two CPU cores.
// Usage: node scripts/benchmark-solver.mjs [trials per row] [suite] [other star list .json]
// Set SEED to another number for fresh random images.
// Suites: count, stress, hint, fake, all. The star list replaces the solver's own catalog as the true sky.
import { readFileSync } from "node:fs";
import { availableParallelism, cpus } from "node:os";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function buildRows(suite, trials) {
  const rows = [];
  const add = (group, label, spec) => rows.push({ group, label, trials, ...spec });
  if (suite === "count" || suite === "all") {
    for (const known of [false, true])
      for (const falseFraction of [0, 0.2, 0.4, 0.6])
        for (const real of [5, 6, 7, 8, 10, 12, 15, 20, 30, 40])
          add(known ? "known lens" : "unknown lens", `${real} real, ${falseFraction * 100}% false`, { known, field: { real, falseFraction } });
  }
  if (suite === "stress" || suite === "all") {
    const base = { real: 12, falseFraction: 0.2 };
    const cases = {
      "typical (12 real, 20% false)": {},
      "noise 0.3 px": { noisePx: 0.3 },
      "noise 1 px": { noisePx: 1 },
      "noise 1.5 px": { noisePx: 1.5 },
      "brightness error 0.8 mag": { magnitudeError: 0.8 },
      "brightness error 1.2 mag": { magnitudeError: 1.2 },
      "30% of bright stars missing": { missing: 0.3 },
      "50% of bright stars missing": { missing: 0.5 },
      "30% of frame blocked": { blocked: 0.3 },
      "50% of frame blocked": { blocked: 0.5 },
    };
    for (const [label, field] of Object.entries(cases)) add("stress", label, { field: { ...base, ...field } });
    add("stress", "no distortion", { field: base, camera: { k1: 0 } });
    add("stress", "k1 = -0.05", { field: base, camera: { k1: -0.05 } });
    add("stress", "k1 = +0.05", { field: base, camera: { k1: 0.05 } });
    add("stress", "north pole", { field: base, center: [0, 88] });
    add("stress", "south pole", { field: base, center: [0, -88] });
    add("stress", "galactic north pole (sparse)", { field: base, center: [192.9, 27.1] });
    add("stress", "galactic south pole (sparse)", { field: base, center: [12.9, -27.1] });
    add("stress", "4032x3024 photo, 40 real", { field: { ...base, real: 40, noisePx: 1 }, frame: { width: 4032, height: 3024 } });
    add("stress", "1280x720 video", { field: { ...base, noisePx: 0.5 }, frame: { width: 1280, height: 720 } });
  }
  if (suite === "hint" || suite === "all") {
    // The hint is off by the first angle and claims to be within the second.
    for (const [label, hint] of [["no hint", undefined], ["hint 20° off, limit 25°", [20, 25]], ["hint 40° off, limit 50°", [40, 50]], ["wrong hint, 90° off, limit 25°", [90, 25]]])
      for (const [real, falseFraction] of [[5, 0.4], [6, 0.6], [12, 0.2]]) add("direction hint, unknown lens", `${label}, ${real}+${falseFraction * 100}%`, { hint, field: { real, falseFraction } });
    for (const count of [6, 10, 20]) add("direction hint, no solution", `mirrored, ${count} points, limit 25°`, { hint: [0, 25], fake: "mirrored", count });
  }
  if (suite === "fake" || suite === "all") {
    for (const known of [false, true])
      for (const kind of ["uniform", "clumped", "mirrored"])
        for (const count of [6, 8, 10, 15, 25, 40]) add("no solution", `${kind}, ${count} points${known ? ", known lens" : ""}`, { known, fake: kind, count });
  }
  return rows;
}

if (isMainThread) {
  const [trials = 200, suite = "all", sky] = process.argv.slice(2);
  const rows = buildRows(suite, Number(trials));
  if (!rows.length) throw new Error(`Unknown suite ${suite}`);
  const results = rows.map(() => []);
  const threads = Math.max(1, availableParallelism() - 2);
  const started = Date.now();
  // Trials are dealt out by number, so results do not depend on the number of threads.
  await Promise.all(
    Array.from({ length: threads }, (_, index) =>
      new Promise((resolve, reject) => {
        const worker = new Worker(new URL(import.meta.url), { workerData: { rows, sky, index, threads } });
        worker.on("message", ({ row, result }) => results[row].push(result));
        worker.on("error", reject);
        worker.on("exit", (code) => (code ? reject(new Error(`Worker exited with ${code}`)) : resolve()));
      }),
    ),
  );
  console.log(`${cpus()[0].model}, ${threads} threads, Node ${process.version}, ${((Date.now() - started) / 1000).toFixed(0)} s`);
  const quantile = (values, q) => (values.length ? values.sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(q * values.length))] : NaN);
  const minutes = (values, q) => (values.length ? (60 * quantile(values, q)).toFixed(1) : "-");
  let group = "";
  let wrong = 0;
  let total = 0;
  const fakes = [];
  rows.forEach((row, r) => {
    if (row.group !== group) {
      group = row.group;
      console.log(`\n${group}\n${"case".padEnd(38)} trials  solved  wrong  center' 50%/95%  corner' 50%/95%/max   ms 50%/95%  best chance`);
    }
    const all = results[r];
    const solved = all.filter((t) => t.solved);
    const bad = solved.filter((t) => t.wrong);
    const good = solved.filter((t) => !t.wrong);
    wrong += bad.length;
    total += all.length;
    const center = good.map((t) => t.center);
    const corner = good.map((t) => t.corner);
    const ms = all.map((t) => t.ms);
    console.log(
      row.label.padEnd(38),
      String(all.length).padStart(6),
      `${((100 * good.length) / all.length).toFixed(1)}%`.padStart(7),
      String(bad.length).padStart(6),
      `${minutes(center, 0.5)}/${minutes(center, 0.95)}`.padStart(16),
      `${minutes(corner, 0.5)}/${minutes(corner, 0.95)}/${minutes(corner, 1)}`.padStart(20),
      `${quantile(ms, 0.5).toFixed(0)}/${quantile(ms, 0.95).toFixed(0)}`.padStart(12),
      row.fake ? `1e${Math.min(...all.map((t) => t.chance)).toFixed(1)}`.padStart(12) : "",
    );
    for (const t of bad) console.log(`   wrong: trial ${t.trial}, ${t.matched} matched, chance 1e${t.chance.toFixed(1)}, center ${t.center.toFixed(2)}°, corner ${t.corner.toFixed(2)}°`);
    if (row.fake) fakes.push(...all.map((t) => t.chance));
  });
  if (fakes.length) {
    // The predicted chance should be an upper bound on how often it happens.
    console.log(`\nBest match in ${fakes.length} images with no solution`);
    for (const x of [0, -1, -2, -3, -4, -5]) console.log(`  chance below 1e${x}: ${fakes.filter((c) => c < x).length} images`);
  }
  console.log(`\nWrong solutions: ${wrong} of ${total} images`);
} else {
  const load = async (path) => (await runnerImport(path, { root: ROOT, configFile: false, logLevel: "error" })).module;
  const { prepareSolver, solveWithReport } = await load("./src/solver/index.ts");
  const synthetic = await load("./src/solver/synthetic.ts");
  const { disturb, pointingError, trueRotation, WRONG_DEGREES } = await load("./src/solver/trial.ts");
  const { rows, sky: skyFile, index, threads } = workerData;
  const sky = JSON.parse(readFileSync(skyFile ?? `${ROOT}/src/solver/data/stars.json`, "utf8"));
  const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  prepareSolver();
  rows.forEach((row, r) => {
    for (let trial = index; trial < row.trials; trial += threads) {
      const random = synthetic.seededRandom(Number(process.env.SEED ?? 1) + r * 1_000_003 + trial * 7919);
      const camera = { ...synthetic.randomCamera(random, row.frame), ...row.camera };
      if (row.center) camera.center = { ra: (row.center[0] * Math.PI) / 180, dec: (row.center[1] * Math.PI) / 180 };
      const stars = row.fake
        ? synthetic.fakeField(random, row.fake, camera, sky, row.count)
        : synthetic.syntheticField(random, camera, sky, { ...synthetic.TYPICAL_FIELD, ...row.field }).stars;
      const { width, height } = camera;
      const lens = { width, height, focalPx: camera.focalPx * (1 + 0.002 * synthetic.gaussian(random)), k1: camera.k1 + 0.002 * synthetic.gaussian(random) };
      const options = row.known ? { previous: { camera: lens, rotation: identity, matchedStars: 0, rmsPx: 0 } } : {};
      if (row.hint) options.near = { rotation: disturb(random, trueRotation(camera), (row.hint[0] * Math.PI) / 180), maxError: (row.hint[1] * Math.PI) / 180 };
      const start = performance.now();
      const report = solveWithReport(stars, width, height, options);
      const ms = performance.now() - start;
      const result = { trial, ms, chance: report.log10FalseMatches, solved: report.solution !== null };
      if (report.solution) {
        const error = pointingError(report.solution, camera);
        Object.assign(result, error, { matched: report.solution.matchedStars, wrong: Boolean(row.fake) || Math.max(error.center, error.corner) > WRONG_DEGREES });
      }
      parentPort.postMessage({ row: r, result });
    }
  });
}
