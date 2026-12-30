import "../offline/register";
import "./page.css";
import type { CatalogEntry, Place } from "../sky";
import { constellationIn, describePush, findTargets, inPicture, landmarks, targetPosition } from "./aim";
import { LiveCamera, wait, type Size } from "./camera";
import { describeCameraError, listControls, withoutIds, type Control } from "./controls";
import { Recorder, type Recording } from "./recorder";
import type { ConfirmedStar, StackResult } from "./run";
import type { SolveJob, StackSolution } from "./solve-worker";
import { ENOUGH_STARS, FEWEST_STARS, judge, judgeClipping, noiseGain } from "./verdict";

type RunKind = "sky" | "covered";

interface FinishedRun extends Recording {
  kind: RunKind;
  startedAt: Date;
  /** The first frame, which is what star positions and solutions refer to. */
  framesFrom: Date;
  cameraLabel: string;
  settings: Record<string, unknown>;
  capabilities: Record<string, unknown> | null;
  orientation: { start: string; end: string };
  extra: { applied: unknown; rateSamples: unknown };
  /** One for each stack, as the solver gets to it. */
  solutions: StackSolution[];
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const video = $<HTMLVideoElement>("video");
const lens = $<HTMLSelectElement>("lens");
const size = $<HTMLSelectElement>("size");
const camera = new LiveCamera(video);

let recorder: Recorder | null = null;
let running = false;
let cancelled = false;
let wakeLock: WakeLockSentinel | null = null;
let covered: FinishedRun | null = null;
let shown: { run: FinishedRun; index: number } | null = null;
let files: File[] = [];
let links: string[] = [];

function show(...ids: string[]): void {
  for (const id of ["welcome", "viewer", "setup", "running", "result"]) $(id).hidden = !ids.includes(id);
  document.body.classList.toggle("busy", ids.includes("running"));
  scrollTo(0, 0);
}

function notify(id: string, message: string | null): void {
  $(id).textContent = message ?? "";
  $(id).hidden = !message;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const format = (value: unknown) => (typeof value === "number" ? String(Math.round(value * 1000) / 1000) : String(value ?? "not reported"));

// Setup

async function openCamera(deviceId?: string): Promise<void> {
  if (!window.isSecureContext) {
    return notify("notice", "Phone cameras only work on secure pages. Open this page with an address that starts with https://");
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    return notify("notice", "This browser doesn't give web pages access to a camera. Open the page in Safari.");
  }
  $<HTMLButtonElement>("open").disabled = true;
  notify("notice", null);
  try {
    const [width, height] = size.value.split("x").map(Number) as [number, number];
    await camera.open({ width, height } satisfies Size, deviceId);
    camera.track?.addEventListener("ended", () => {
      recorder?.stop("The camera stopped.");
      if (!running) cameraLost("The camera stopped. Start it again.");
    });
    show("viewer", "setup");
    renderSetup();
    // Safari can take a moment to report the real size.
    await wait(1000);
    renderCameraInfo();
  } catch (error) {
    cameraLost(describeCameraError(error));
  } finally {
    $<HTMLButtonElement>("open").disabled = false;
  }
}

function cameraLost(message: string): void {
  camera.close();
  show("welcome");
  notify("notice", message);
}

function renderSetup(): void {
  const current = camera.settings["deviceId"];
  lens.replaceChildren(
    ...camera.cameras.map((c, i) => new Option(c.label || `Camera ${i + 1}`, c.deviceId, false, c.deviceId === current || c.label === camera.track?.label)),
  );
  renderCameraInfo();
  renderControls();
}

function renderCameraInfo(): void {
  const rate = camera.settings["frameRate"];
  const fps = typeof rate === "number" ? `${format(rate)} frames/s reported` : "frame rate not reported";
  $("camera-info").textContent = `${camera.track?.label || "Unnamed camera"}, ${video.videoWidth} × ${video.videoHeight}, ${fps}`;
}

function renderControls(message?: { name: string; text: string }): void {
  const box = $("controls");
  const controls = listControls(camera.capabilities, camera.settings);
  const missing = controls.filter((c) => c.kind === "unavailable");
  box.replaceChildren(...controls.filter((c) => c.kind !== "unavailable").map((c) => controlRow(c, message)));
  if (missing.length) {
    const row = document.createElement("div");
    row.className = "control";
    row.innerHTML = "<strong>Unavailable here</strong>";
    const reasons = [...new Set(missing.map((c) => c.reason))];
    for (const reason of reasons) {
      const line = document.createElement("p");
      line.className = "hint";
      line.textContent = `${missing.filter((c) => c.reason === reason).map((c) => c.label).join(", ")}: ${reason}`;
      row.append(line);
    }
    box.append(row);
  }
}

function controlRow(control: Control, message?: { name: string; text: string }): HTMLElement {
  const row = document.createElement("div");
  row.className = "control";
  if (control.kind === "unavailable") return row;
  const title = document.createElement("div");
  const name = document.createElement("strong");
  name.textContent = control.label;
  const value = document.createElement("span");
  value.textContent = ` ${format(control.value)}`;
  title.append(name, value);
  row.append(title);

  const apply = async (wanted: number | string, step?: number) => {
    for (const el of row.querySelectorAll<HTMLButtonElement>("button")) el.disabled = true;
    const result = await camera.set(control.name, wanted, step);
    const now = `The camera now reports ${format(result.actual)}.`;
    const text = result.error ? `Refused: ${result.error}` : result.worked ? `Took effect. ${now}` : `Did not take effect. ${now}`;
    renderControls({ name: control.name, text });
    renderCameraInfo();
  };

  if (control.kind === "choice") {
    const choices = document.createElement("div");
    choices.className = "choices";
    for (const option of control.options) {
      const button = document.createElement("button");
      button.textContent = option;
      button.setAttribute("aria-pressed", String(option === control.value));
      button.onclick = () => void apply(option);
      choices.append(button);
    }
    row.append(choices);
  } else {
    const slider = document.createElement("input");
    slider.type = "range";
    slider.min = String(control.min);
    slider.max = String(control.max);
    slider.step = String(control.step);
    slider.value = String(control.value ?? control.min);
    slider.setAttribute("aria-label", control.label);
    const button = document.createElement("button");
    button.textContent = `Set to ${format(Number(slider.value))}`;
    slider.oninput = () => (button.textContent = `Set to ${format(Number(slider.value))}`);
    button.onclick = () => void apply(Number(slider.value), control.step);
    row.append(slider, button);
  }
  if (message?.name === control.name) {
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    status.textContent = message.text;
    row.append(status);
  }
  return row;
}

// Running

async function keepAwake(): Promise<boolean> {
  try {
    wakeLock = (await navigator.wakeLock?.request("screen")) ?? null;
  } catch {
    wakeLock = null;
  }
  return wakeLock !== null;
}

const orientation = () => screen.orientation?.type ?? "unknown";

async function startRun(kind: RunKind): Promise<void> {
  if (running) return;
  running = true;
  cancelled = false;
  const startedAt = new Date();
  const orientationAtStart = orientation();
  const status = $("run-status");
  $("run-title").textContent = kind === "sky" ? "Sky run" : "Lens-covered run";
  $("run-count").textContent = "–";
  $<HTMLProgressElement>("run-progress").value = 0;
  status.textContent = "";
  show("viewer", "running");
  const awake = await keepAwake();
  const awakeNote = awake ? "The screen will stay on." : "This browser can't keep the screen on. Set Auto-Lock to Never.";

  try {
    for (let s = 5; s > 0 && !cancelled; s--) {
      $("run-label").textContent = `Let go of the phone. Starting in ${s}.`;
      status.textContent = awakeNote;
      await wait(1000);
    }
    if (kind === "sky" && $<HTMLInputElement>("auto-rate").checked && !cancelled) {
      $("run-label").textContent = "Looking for the brightest picture";
      await camera.findBrightestRate((rate) => (status.textContent = `Trying ${format(rate)} frames per second`), () => cancelled);
    }
    if (cancelled) return show("viewer", "setup");

    remember("running");
    const thing = (n: number) => (kind === "sky" ? plural(n, "star") : plural(n, "false detection"));
    $("run-label").textContent = "Collecting frames";
    recorder = new Recorder(video, Number($<HTMLSelectElement>("length").value), {
      onProgress(progress) {
        $<HTMLProgressElement>("run-progress").value = progress.usedBlocks / progress.targetBlocks;
        const dropped = progress.rejectedBlocks ? ` ${progress.rejectedBlocks} s dropped because the stars didn't line up.` : "";
        status.textContent =
          progress.rejectedInARow >= 5
            ? "The stars no longer line up. Clouds, or the scope was moved."
            : `${progress.usedBlocks} of ${progress.targetBlocks} s, ${progress.frames} frames.${dropped}`;
      },
      onResult(result) {
        $("run-count").textContent = String(result.stars.length);
        $("run-label").textContent = `${thing(result.stars.length).replace(/^\d+ /, "")} in ${stackName(result)}`;
      },
    });
    const framesFrom = new Date();
    const recording = await recorder.run();
    const run: FinishedRun = {
      ...recording,
      kind,
      startedAt,
      framesFrom,
      solutions: [],
      cameraLabel: camera.track?.label ?? "",
      settings: withoutIds(camera.settings) ?? {},
      capabilities: withoutIds(camera.capabilities),
      orientation: { start: orientationAtStart, end: orientation() },
      extra: { applied: [...camera.applied], rateSamples: camera.rateSamples },
    };
    if (kind === "covered") covered = run;
    show("result");
    await renderResult(run);
  } catch (error) {
    show("viewer", "setup");
    notify("setup-notice", `The run failed. ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    remember(null);
    recorder = null;
    running = false;
    void wakeLock?.release().catch(() => {});
    wakeLock = null;
    if (camera.track?.readyState === "live") renderSetup();
    else if ($("result").hidden) cameraLost("The camera stopped. Start it again.");
  }
}

/** Lets the next visit notice that Safari killed the page mid-run. */
function remember(state: string | null): void {
  try {
    if (state) localStorage.setItem("camera-test-run", state);
    else localStorage.removeItem("camera-test-run");
  } catch {
    // Private browsing. Only the hint is lost.
  }
}

// Results

function stackName(result: StackResult): string {
  return result.blocks === 0 ? "1 frame" : `${format(result.seconds)} s`;
}

const movingIn = (stars: readonly ConfirmedStar[]) => stars.filter((s) => s.origin === "sky").length;

async function renderResult(run: FinishedRun): Promise<void> {
  const { results, levels } = run.analysis;
  const last = results.at(-1);
  const final = last && last.blocks > 0 ? last : undefined;
  const stars = final?.stars.length ?? 0;
  notify("result-notice", run.stoppedBecause);
  $("result-count").textContent = final ? String(stars) : "–";

  const verdict = document.createElement("strong");
  const detail = document.createElement("p");
  if (run.kind === "sky") {
    const { title, detail: text } = judge(final);
    $("result-label").textContent = final
      ? `${plural(stars, "star").replace(/^\d+ /, "")} in a ${stackName(final)} stack. ${movingIn(final.stars)} shown to drift with the sky.`
      : "No stack to count";
    verdict.textContent = title;
    detail.textContent = `${text} In simulated tests, ${ENOUGH_STARS} stars were nearly always enough to work out where the camera points. ${FEWEST_STARS} usually were, and fewer often were not. Real photos may need more.`;
  } else {
    const lit = levels.medianCode > 40;
    $("result-label").textContent = final ? `false ${stars === 1 ? "detection" : "detections"} in a ${stackName(final)} stack` : "No stack to check";
    verdict.textContent = !final ? "No answer" : lit ? "Is the lens covered?" : stars === 0 ? "No false stars" : "Some false stars";
    detail.textContent = !final
      ? "The run was too short."
      : lit
        ? "The picture isn't dark, so this run doesn't measure false stars. Cover the lens completely and try again."
        : stars === 0
          ? "The camera's own noise didn't look like stars."
          : "These are probably hot pixels. In a long enough sky run they get sorted out, because they don't drift with the sky.";
  }
  $("verdict").replaceChildren(verdict, detail);

  const most = Math.max(1, ...results.map((r) => r.stars.length));
  $("stacks").replaceChildren(
    ...results.map((result, index) => {
      const button = document.createElement("button");
      const bar = document.createElement("span");
      bar.className = "bar";
      bar.style.width = `${(100 * result.stars.length) / most}%`;
      const label = document.createElement("span");
      label.textContent = stackName(result);
      const n = document.createElement("span");
      n.className = "n";
      n.textContent = String(result.stars.length);
      const solved = document.createElement("span");
      solved.className = "solved";
      button.append(label, bar, n, solved);
      button.onclick = () => showImage(run, index);
      return button;
    }),
  );
  renderTrust(run, final);
  if (results.length) showImage(run, results.length - 1);
  $("solved").hidden = true;
  if (run.kind === "sky" && results.length) await solve(run);
  if (shown?.run === run) await prepareFiles(run);
}

// Solving

let solver: Worker | null = null;
let place: Place | null = null;
let target: CatalogEntry | null = null;

const bestSolution = (run: FinishedRun) =>
  run.solutions.filter((s) => s.solution).sort((a, b) => b.solution!.matchedStars - a.solution!.matchedStars)[0]?.solution ?? null;

/** Settles once every stack has been tried, or the solver has given up. */
function solve(run: FinishedRun): Promise<void> {
  const { width, height, results } = run.analysis;
  const zoom = Number(run.settings["zoom"]) || 1;
  const job: SolveJob = { width, height, zoom, stacks: results.map((r) => r.stars.map(({ x, y, flux }) => ({ x, y, flux }))) };
  $("solved").hidden = false;
  $("finder").hidden = true;
  $("solved-title").textContent = "Working out where the camera points…";
  $("solved-detail").textContent = "";
  $("push-text").textContent = "";
  $("push-hint").hidden = true;
  solver?.terminate();
  const worker = (solver = new Worker(new URL("./solve-worker.ts", import.meta.url), { type: "module" }));
  return new Promise((resolve) => {
    const finish = (failure?: string) => {
      worker.terminate();
      if (shown?.run === run) renderSolution(run, failure);
      resolve();
    };
    worker.onerror = () => finish("The star solver stopped working. The star count above is not affected.");
    worker.onmessage = ({ data }: MessageEvent<StackSolution>) => {
      run.solutions.push(data);
      if (shown?.run !== run) return finish();
      const mark = $("stacks").children[data.index]?.querySelector(".solved");
      if (mark) mark.textContent = data.solution ? "solved" : "not solved";
      if (run.solutions.length === results.length) finish();
    };
    worker.postMessage(job);
  });
}

function renderSolution(run: FinishedRun, failure?: string): void {
  const solution = bestSolution(run);
  const { results } = run.analysis;
  $("finder").hidden = !solution;
  if (!solution) {
    const most = Math.max(0, ...results.map((r) => r.stars.length));
    $("solved-title").textContent = "Not solved";
    $("solved-detail").textContent = failure ??
      (most < 5
        ? `The solver needs at least 5 stars and works best with ${ENOUGH_STARS}.`
        : "The stars found don't match any part of the sky for certain. Trees, lights, cloud or a lens other than the 1x camera can cause this.");
    return;
  }
  const shortest = Math.min(...run.solutions.filter((s) => s.solution).map((s) => s.index));
  $("solved-title").textContent = `Solved: pointing at ${constellationIn(solution)}`;
  $("solved-detail").textContent =
    `${plural(solution.matchedStars, "star")} matched the catalog. The shortest stack that worked was ${stackName(results[shortest]!)}. This is stronger proof than the star count. The picture below names what it should show, so you can check it.`;
  showImage(run, shown!.index);
  if (target) pickTarget(target);
}

function renderMatches(): void {
  const found = findTargets($<HTMLInputElement>("target").value);
  $("matches").replaceChildren(
    ...found.map((entry) => {
      const button = document.createElement("button");
      const type = document.createElement("span");
      type.textContent = entry.type;
      button.append(entry.title, type);
      button.onclick = () => pickTarget(entry);
      return button;
    }),
  );
  if (!found.length && $<HTMLInputElement>("target").value.trim()) $("matches").textContent = "Nothing found.";
}

function pickTarget(entry: CatalogEntry): void {
  const solution = shown && bestSolution(shown.run);
  if (!shown || !solution) return;
  target = entry;
  $<HTMLInputElement>("target").value = entry.title;
  $<HTMLInputElement>("target").blur();
  $("matches").replaceChildren();
  $("push-text").textContent = "";
  $("push-hint").hidden = true;
  $("push").hidden = false;
  const inside = inPicture(solution, targetPosition(entry, shown.run.framesFrom));
  $("target-place").textContent = inside ? `${entry.title} is in the picture, marked with a cross.` : `${entry.title} is outside the picture.`;
  showImage(shown.run, shown.index);
  if (place) showPush();
}

function showPush(): void {
  const solution = shown && bestSolution(shown.run);
  if (!shown || !solution || !target || !place) return;
  $("push-text").textContent = describePush(solution, shown.run.framesFrom, target, place, new Date());
  $("push-hint").hidden = false;
}
// The sky keeps moving.
setInterval(() => !$("push-hint").hidden && showPush(), 5000);

function askForPlace(): void {
  if (place) return showPush();
  $("push-text").textContent = "Finding your location…";
  const failed = () => ($("push-text").textContent = "Directions need your location, which stays on the phone. Allow it for this site and try again.");
  if (!navigator.geolocation) return void failed();
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      place = { lat: (coords.latitude * Math.PI) / 180, lon: (coords.longitude * Math.PI) / 180 };
      showPush();
    },
    failed,
    { timeout: 20000, maximumAge: 3600000 },
  );
}

function renderTrust(run: FinishedRun, final: StackResult | undefined): void {
  const { results, levels, blocks } = run.analysis;
  const rows: [string, string][] = [];
  if (final) {
    rows.push([
      "Seen twice",
      `Each counted star was found separately in the first and second half of the frames. ${plural(final.unconfirmed, "other spot")} failed that check. Luck alone would give about ${final.chanceMatches.toFixed(1)}.`,
    ]);
    rows.push([
      "Moved with the sky",
      final.motionPx < 2
        ? `The picture moved under 2 pixels, too little to tell stars from hot pixels.`
        : `The picture moved up to ${Math.round(final.motionPx)} pixels. ${movingIn(final.stars)} spots moved with it, ${final.fixed.length} stayed put and were left out, and ${final.stars.length - movingIn(final.stars)} are uncertain.`,
    ]);
  }
  if (run.kind === "sky") {
    const same =
      covered && covered.analysis.width === run.analysis.width && covered.analysis.height === run.analysis.height &&
      covered.settings["frameRate"] === run.settings["frameRate"];
    const count = covered?.analysis.results.at(-1)?.stars.length ?? 0;
    rows.push([
      "Lens-covered run",
      covered ? `${plural(count, "false detection")}${same ? "." : ", but with different camera settings."}` : "Not done yet. Do one next, with the same settings.",
    ]);
  }
  const clipping = judgeClipping(levels);
  rows.push([clipping.title, `${clipping.detail} Typical level: ${levels.medianCode} of 255.`]);
  const single = results[0];
  if (final && single?.blocks === 0) {
    const gain = noiseGain(single, final);
    const falling = gain.measured > 0.5 * gain.ideal;
    rows.push([
      falling ? "Stacking is working" : "Stacking helps less than it should",
      `Noise fell ${gain.measured.toFixed(1)} times. Ideal is ${gain.ideal.toFixed(1)}.${falling ? "" : " The phone's noise reduction or a fixed pattern is probably limiting it."}`,
    ]);
  }
  const used = blocks.filter((b) => b.used);
  const aligned = used.filter((b) => b.matches > 0).length;
  if (used.length > 1) {
    rows.push(["Alignment", `${aligned} of ${used.length - 1} s lined up on stars.${aligned < used.length - 1 ? " The rest had too few stars, so they were added as they were." : ""} ${blocks.length - used.length} s dropped.`]);
  }
  if (final?.fwhm) rows.push(["Star width", `${final.fwhm.toFixed(1)} pixels. Much over 5 suggests poor focus.`]);
  const { timings } = run;
  rows.push([
    "Frames",
    `${timings.framesUsed} used and ${timings.framesSkipped} skipped in ${Math.round(run.analysis.durationMs / 1000)} s. ${run.analysis.width} × ${run.analysis.height}, ${run.cameraLabel || "unnamed camera"}.`,
  ]);
  $("trust").replaceChildren(
    ...rows.flatMap(([term, text]) => {
      const dt = document.createElement("dt");
      dt.textContent = term;
      const dd = document.createElement("dd");
      dd.textContent = text;
      return [dt, dd];
    }),
  );
}

function paint(canvas: HTMLCanvasElement, run: FinishedRun, index: number, tint: boolean): CanvasRenderingContext2D {
  const { width, height } = run.analysis;
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  const pixels = context.createImageData(width, height);
  const { gray } = run.images[index]!;
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    const v = gray[i]!;
    pixels.data[p] = v;
    pixels.data[p + 1] = tint ? v * 0.2 : v;
    pixels.data[p + 2] = tint ? v * 0.12 : v;
    pixels.data[p + 3] = 255;
  }
  context.putImageData(pixels, 0, 0);
  return context;
}

function showImage(run: FinishedRun, index: number): void {
  shown = { run, index };
  [...$("stacks").children].forEach((el, i) => el.setAttribute("aria-pressed", String(i === index)));
  const canvas = $<HTMLCanvasElement>("image");
  const context = paint(canvas, run, index, true);
  const { stars, fixed } = run.analysis.results[index]!;
  const full = $("image-box").classList.contains("full");
  const displayed = full ? canvas.width / devicePixelRatio : Math.min(canvas.width, $("image-box").clientWidth || canvas.width);
  const unit = canvas.width / displayed;
  context.lineWidth = 1.5 * unit;
  context.strokeStyle = "#ff9d8c";
  const r = 8 * unit;
  for (const star of stars) {
    context.setLineDash(star.origin === "sky" ? [] : [3 * unit, 3 * unit]);
    context.beginPath();
    context.arc(star.x, star.y, r, 0, 2 * Math.PI);
    context.stroke();
  }
  context.setLineDash([]);
  for (const spot of fixed) context.strokeRect(spot.x - r, spot.y - r, 2 * r, 2 * r);
  const solution = bestSolution(run);
  if (solution) drawSky(context, run, solution, unit);
  canvas.style.width = full ? `${displayed}px` : "";
  $("legend").textContent = "Circles are counted stars. Dashed circles couldn't be shown to drift with the sky. Squares stayed put and aren't counted. The image is brightened.";
}

/** Names what the solution says is in the picture, so it can be checked by eye. */
function drawSky(context: CanvasRenderingContext2D, run: FinishedRun, solution: NonNullable<ReturnType<typeof bestSolution>>, unit: number): void {
  const { width } = context.canvas;
  context.font = `600 ${13 * unit}px system-ui, sans-serif`;
  context.textBaseline = "middle";
  const placed: { from: number; to: number; y: number }[] = [];
  const name = (text: string, x: number, y: number) => {
    const length = context.measureText(text).width;
    const left = x + 12 * unit + length > width;
    const from = left ? x - 12 * unit - length : x + 12 * unit;
    if (placed.some((p) => Math.abs(p.y - y) < 15 * unit && from < p.to && from + length > p.from)) return;
    placed.push({ from, to: from + length, y });
    context.textAlign = left ? "right" : "left";
    context.strokeStyle = "#000";
    context.lineWidth = 3 * unit;
    context.strokeText(text, x + (left ? -12 : 12) * unit, y);
    context.fillStyle = "#ffc2b8";
    context.fillText(text, x + (left ? -12 : 12) * unit, y);
  };
  // The target first, so its label always fits.
  const at = target && inPicture(solution, targetPosition(target, run.framesFrom));
  if (at) {
    context.strokeStyle = "#fff";
    context.lineWidth = 2 * unit;
    context.beginPath();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      context.moveTo(at.x + 5 * dx * unit, at.y + 5 * dy * unit);
      context.lineTo(at.x + 18 * dx * unit, at.y + 18 * dy * unit);
    }
    context.stroke();
    name(target!.id, at.x + 8 * unit, at.y);
  }
  for (const { x, y, label, kind } of landmarks(solution)) {
    if (label === target?.id) continue;
    if (kind === "deep-sky") {
      context.strokeStyle = "#ffc2b8";
      context.lineWidth = 1.5 * unit;
      context.strokeRect(x - 7 * unit, y - 7 * unit, 14 * unit, 14 * unit);
    }
    name(label, x, y);
  }
}

const round = (value: number, digits = 3) => Number(value.toFixed(digits));

function report(run: FinishedRun): unknown {
  const star = (s: ConfirmedStar) => ({
    x: round(s.x), y: round(s.y), flux: Number(s.flux.toPrecision(5)), snr: round(s.snr, 1), fwhm: round(s.fwhm, 2), origin: s.origin,
  });
  const describe = (r: FinishedRun) => ({
    kind: r.kind,
    startedAt: r.startedAt.toISOString(),
    framesFrom: r.framesFrom.toISOString(),
    camera: r.cameraLabel,
    settings: r.settings,
    capabilities: r.capabilities,
    appliedSettings: r.extra.applied,
    frameRateTest: r.extra.rateSamples,
    orientation: r.orientation,
    stoppedBecause: r.stoppedBecause,
    timings: r.timings,
    width: r.analysis.width,
    height: r.analysis.height,
    durationMs: round(r.analysis.durationMs, 0),
    levels: r.analysis.levels,
    clipping: judgeClipping(r.analysis.levels).kind,
    verdict: r.kind === "sky" ? judge(r.analysis.results.at(-1)).kind : null,
    blocks: r.analysis.blocks,
    stacks: r.analysis.results.map((s) => ({ ...s, stars: s.stars.map(star), fixed: s.fixed.map(star) })),
    solutions: r.solutions,
  });
  return {
    format: "dobnudge-camera-test-1",
    notes: "Pixel (0, 0) is the center of the top-left pixel. Star positions are where they were in the first second of the run. Flux is linear.",
    userAgent: navigator.userAgent,
    ...describe(run),
    image: { stack: run.analysis.results.length - 1, stretch: run.images.at(-1)?.stretch ?? null },
    coveredRun: run.kind === "sky" && covered ? describe(covered) : null,
  };
}

/** Builds the files ahead of time, because Safari only opens the share sheet straight from a tap. */
async function prepareFiles(run: FinishedRun): Promise<void> {
  const share = $<HTMLButtonElement>("share");
  share.hidden = true;
  for (const link of links) URL.revokeObjectURL(link);
  files = [];
  links = [];
  const name = `dobnudge-${run.kind}-${run.startedAt.toISOString().slice(0, 19).replace(/[:T]/g, "-")}`;
  if (run.images.length) {
    const canvas = document.createElement("canvas");
    paint(canvas, run, run.images.length - 1, false);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    canvas.width = 0;
    if (blob) files.push(new File([blob], `${name}.png`, { type: "image/png" }));
  }
  files.push(new File([JSON.stringify(report(run), null, 1)], `${name}.json`, { type: "application/json" }));
  for (const [id, type] of [["save-image", "image/png"], ["save-data", "application/json"]] as const) {
    const link = $<HTMLAnchorElement>(id);
    const file = files.find((f) => f.type === type);
    link.hidden = !file;
    if (!file) continue;
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    links.push(link.href);
  }
  share.hidden = !navigator.canShare?.({ files });
}

// Wiring

$("open").onclick = () => void openCamera();
size.onchange = () => void openCamera(lens.value || undefined);
lens.onchange = () => void openCamera(lens.value);
$("run-sky").onclick = () => (notify("setup-notice", null), void startRun("sky"));
$("run-covered").onclick = () => (notify("setup-notice", null), void startRun("covered"));
$("target").oninput = renderMatches;
$("target").onkeydown = (event) => {
  const [first] = findTargets($<HTMLInputElement>("target").value, 1);
  if (event.key === "Enter" && first) pickTarget(first);
};
$("push").onclick = askForPlace;
$("stop").onclick = () => {
  cancelled = true;
  recorder?.stop("Stopped by hand.");
};
$("again").onclick = () => {
  if (camera.track?.readyState === "live") show("viewer", "setup");
  else cameraLost("The camera stopped. Start it again.");
  void video.play().catch(() => {});
};
$("zoom").onclick = () => {
  const full = $("image-box").classList.toggle("full");
  $("zoom").textContent = full ? "Fit to screen" : "Show full size";
  if (shown) showImage(shown.run, shown.index);
};
$("share").onclick = () => {
  navigator.share({ files }).catch((error: unknown) => {
    if ((error as Error).name !== "AbortError") notify("result-notice", "Sharing failed. Use the save buttons instead.");
  });
};
document.addEventListener("visibilitychange", () => {
  if (document.hidden && running) {
    cancelled = true;
    recorder?.stop("The page was hidden, which pauses the camera.");
  }
});

try {
  if (localStorage.getItem("camera-test-run")) {
    size.value = "1920x1080";
    notify("notice", "The last run was cut off, perhaps because the phone ran out of memory. Resolution is now set to 1080p.");
    remember(null);
  }
} catch {
  // Private browsing.
}
if (!window.isSecureContext) {
  notify("notice", "Phone cameras only work on secure pages. Open this page with an address that starts with https://");
}
