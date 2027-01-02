import "../offline/register";
import "../camera/page.css";
import "./style.css";
import { findTargets, middleOf } from "../camera/aim";
import { LiveCamera, onVideoFrame } from "../camera/camera";
import { describeCameraError } from "../camera/controls";
import type { CatalogEntry, Place } from "../sky";
import type { Solution } from "../types";
import type { Attempt } from "./fix-finder";
import { align, alignmentStars, guide, readAlignment, type Alignment, type Arrow } from "./guide";
import { Tracker } from "./tracker";
import type { FromWorker, ToWorker } from "./worker";

const DEG = Math.PI / 180;
/** Tapping shakes the phone, so the frames for lining up start this long after. */
const SETTLE_MS = 1500;
const ALIGNMENT_KEY = "live-alignment";
const RUNNING_KEY = "live-running";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const video = $<HTMLVideoElement>("video");
const query = $<HTMLInputElement>("query");
const canvas = document.createElement("canvas");
const camera = new LiveCamera(video);
const tracker = new Tracker();

type Screen = "welcome" | "align" | "guide" | "search";
let screenShown: Screen = "welcome";
let place: Place | null = null;
let placeProblem = false;
let target: CatalogEntry | null = null;
let alignment: Alignment | null = null;
let skipped = false;
/** The star in the eyepiece, until a fix from after the tap arrives. */
let waiting: { star: CatalogEntry; from: number; problem: string } | null = null;
let attempt: Attempt | null = null;
let worker: Worker | null = null;
let stopFrames = () => {};
/** Use 1080p instead of 4K. */
let small = false;
let wakeLock: WakeLockSentinel | null = null;

/** Storage can be blocked. Then only the memory between visits is lost. */
const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string | null): void {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {
      // Nothing to do.
    }
  },
};

function setText(element: Element, text: string): void {
  // Rewriting the same text would make screen readers repeat it.
  if (element.textContent !== text) element.textContent = text;
}

function show(name: Screen): void {
  if (name !== screenShown) scrollTo(0, 0);
  screenShown = name;
  for (const id of ["welcome", "align", "guide", "search"]) $(id).hidden = id !== name;
  $("viewer").hidden = name === "welcome";
}

/** The screen that is needed next. */
const proceed = () => show(!alignment && !skipped ? "align" : target ? "guide" : "search");

function stop(message: string): void {
  stopFrames();
  worker?.terminate();
  worker = null;
  camera.close();
  store.set(RUNNING_KEY, null);
  waiting = null;
  void wakeLock?.release().catch(() => {});
  wakeLock = null;
  show("welcome");
  setText($("notice"), message);
  $("notice").hidden = !message;
}

// Starting

/** Must run directly inside a tap, or Safari refuses. */
async function askForMotion(): Promise<void> {
  if (!("DeviceOrientationEvent" in window)) return;
  const { requestPermission } = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
  try {
    if (requestPermission && (await requestPermission.call(DeviceOrientationEvent)) !== "granted") return;
  } catch {
    return;
  }
  // The same listener is only ever added once.
  addEventListener("deviceorientation", onOrientation);
}

function onOrientation({ alpha, beta, gamma }: DeviceOrientationEvent): void {
  if (alpha !== null && beta !== null && gamma !== null) tracker.addReading(Date.now(), alpha, beta, gamma);
}

function findPlace(): void {
  placeProblem = false;
  if (!navigator.geolocation) return void (placeProblem = true);
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => (place = { lat: coords.latitude * DEG, lon: coords.longitude * DEG }),
    () => (placeProblem = true),
    { timeout: 20000, maximumAge: 3600000 },
  );
}

async function keepAwake(): Promise<void> {
  try {
    wakeLock = (await navigator.wakeLock?.request("screen")) ?? null;
  } catch {
    wakeLock = null;
  }
}

async function start(): Promise<void> {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    return stop("This needs Safari and an address that starts with https://");
  }
  const button = $<HTMLButtonElement>("start");
  button.disabled = true;
  const motion = askForMotion();
  try {
    await motion;
    // Memory ran out last time if the page never got to say it was closing.
    small ||= store.get(RUNNING_KEY) !== null;
    await camera.open(small ? { width: 1920, height: 1080 } : { width: 3840, height: 2160 });
    camera.track?.addEventListener("ended", () => stop("The camera stopped. Tap Start to go on."));
    store.set(RUNNING_KEY, "yes");
    $("notice").hidden = true;
    if (!place) findPlace();
    void keepAwake();
    alignment = readAlignment(store.get(ALIGNMENT_KEY), Date.now());
    watch();
    proceed();
  } catch (error) {
    stop(describeCameraError(error));
  } finally {
    button.disabled = false;
  }
}

// Watching the stars

function watch(): void {
  stopFrames();
  const context = canvas.getContext("2d", { willReadFrequently: true, alpha: false })!;
  let busy = false;
  let size = "";
  const send = (message: ToWorker, transfer: Transferable[] = []) => worker!.postMessage(message, transfer);
  const begin = (width: number, height: number) => {
    size = `${width}x${height}`;
    canvas.width = width;
    canvas.height = height;
    worker?.terminate();
    attempt = null;
    tracker.clearFix();
    waiting = null;
    // A star only falls on the same pixel in a picture of the same shape.
    if (alignment && (alignment.width !== width || alignment.height !== height)) {
      alignment = null;
      proceed();
    }
    const current = (worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }));
    current.onerror = () => stop("The star solver stopped working. Tap Start to try again.");
    current.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      if (worker !== current) return;
      if (data.type === "failed") return stop(`The star solver stopped. ${data.message}`);
      busy = false;
      if (data.attempt) onAttempt(data.attempt);
    };
    busy = true;
    send({ type: "start", options: { width, height, zoom: Number(camera.settings["zoom"]) || 1, lens: alignment?.lens } });
  };
  stopFrames = onVideoFrame(video, () => {
    const { videoWidth: width, videoHeight: height } = video;
    if (!width) return;
    if (size !== `${width}x${height}`) begin(width, height);
    if (tracker.moving(Date.now())) return send({ type: "reset" });
    if (busy) return;
    busy = true;
    const time = Date.now();
    context.drawImage(video, 0, 0, width, height);
    const rgba = context.getImageData(0, 0, width, height).data;
    send({ type: "frame", rgba, time }, [rgba.buffer]);
  });
}

function onAttempt(result: Attempt): void {
  attempt = result;
  const { solution, from, to } = result;
  if (!solution) return;
  const time = (from + to) / 2;
  tracker.addFix(solution, time);
  if (waiting && from >= waiting.from) finishAlign(solution, time);
  else if (screenShown === "align" && !waiting) renderStars(solution, time);
}

// Lining up

function entryButton(entry: CatalogEntry, pick: (entry: CatalogEntry) => void): HTMLButtonElement {
  const button = document.createElement("button");
  const type = document.createElement("span");
  type.textContent = entry.type;
  button.append(entry.title, type);
  button.onclick = () => pick(entry);
  return button;
}

let starsListed = "";

function renderStars(solution: Solution, time: number): void {
  const stars = alignmentStars(solution, new Date(time));
  // Replacing a button while it is being tapped would lose the tap.
  const names = stars.map((s) => s.id).join();
  if (names === starsListed) return;
  starsListed = names;
  $("stars").replaceChildren(...stars.map((star) => entryButton(star, startAlign)));
}

function startAlign(star: CatalogEntry): void {
  waiting = { star, from: Date.now() + SETTLE_MS, problem: "" };
  render();
}

function finishAlign(solution: Solution, time: number): void {
  const { star } = waiting!;
  const result = align(solution, star, time);
  if (!result) {
    waiting!.problem = `${star.id} isn't in the camera's picture, so the telescope can't be on it. Cancel and pick another star.`;
    return;
  }
  alignment = result;
  skipped = false;
  waiting = null;
  store.set(ALIGNMENT_KEY, JSON.stringify(alignment));
  proceed();
}

// Showing

const degrees = (value: number) => `${value.toFixed(value < 10 ? 1 : 0)}°`;

function renderArrow(id: string, verb: string, { direction, degrees: amount, done }: Arrow): void {
  const box = $(id);
  box.dataset["direction"] = direction;
  box.classList.toggle("done", done);
  setText(box.querySelector("p")!, done ? `${verb}\nOK` : `${verb} ${direction}\n${degrees(amount)}`);
}

function renderStatus(moving: boolean, sensors: boolean, age: number | null): void {
  let text = "Looking for stars…";
  if (moving) text = "Moving. Hold still to check against the stars.";
  else if (age !== null && age < 5000) text = `Stars matched ${Math.max(1, Math.round(age / 1000))} s ago.`;
  else if (attempt && !attempt.solution) {
    text = attempt.spots < 5 ? "Too few stars. Check for clouds or something over the lens." : "The stars don't match yet. Hold the telescope still.";
  }
  if (age !== null && age >= 5000) text += ` Last match ${age < 90000 ? `${Math.round(age / 1000)} s` : `${Math.round(age / 60000)} min`} ago.`;
  if (!sensors) text += " No motion sensors, so the arrows only update while the telescope rests.";
  setText($("status"), text);
}

function render(): void {
  if (screenShown === "welcome") return;
  const now = Date.now();
  const moving = tracker.moving(now);
  const { solution } = tracker;
  const pixel = alignment?.pixel ?? (solution && middleOf(solution));
  const aim = pixel && tracker.aim(pixel, now, screen.orientation?.angle ?? 0);
  renderStatus(moving, tracker.hasSensors(now), aim ? aim.age : null);

  if (screenShown === "align") {
    $("align-pick").hidden = waiting !== null;
    $("align-wait").hidden = waiting === null;
    setText($("skip"), alignment ? "Keep the current one" : "Skip for now");
    $("skip-hint").hidden = alignment !== null;
    if (waiting) setText($("align-text"), waiting.problem || `Keep ${waiting.star.id} centered and let go of the telescope…`);
    return;
  }
  if (screenShown !== "guide" || !target) return;
  setText($("target-name"), target.title);
  setText(
    $("aligned"),
    alignment
      ? `Lined up on ${alignment.star} at ${new Date(alignment.time).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. Line up again if the phone has moved on the tube.`
      : "Not lined up, so the arrows lead to the middle of the camera's picture.",
  );
  const guidance = aim && place && guide(aim, target, place, new Date(now));
  $("arrows").hidden = !guidance || guidance.state === "below-horizon";
  const message = $("message");
  if (!place) return setText(message, placeProblem ? "Directions need your location. Allow it for this site, then open the page again." : "Finding your location…");
  if (!guidance) return setText(message, "Finding out where the telescope points…");
  renderArrow("turn", "Turn", guidance.turn);
  renderArrow("tilt", "Tilt", guidance.tilt);
  $("arrows").classList.toggle("old", guidance.old);
  const messages = {
    push: guidance.nearZenith ? "Almost straight up, so the turn is only rough." : "",
    check: "Nearly there. Let go to check.",
    there: "On target. Look in the eyepiece.",
    "below-horizon": `${target.id} is below the horizon right now.`,
  };
  setText(message, guidance.old && guidance.state !== "below-horizon" ? "The stars haven't been seen for a while, so this may be off." : messages[guidance.state]);
}

function renderMatches(): void {
  const found = findTargets(query.value);
  $("matches").replaceChildren(...found.map((entry) => entryButton(entry, choose)));
  if (!found.length && query.value.trim()) setText($("matches"), "Nothing found.");
}

function choose(entry: CatalogEntry): void {
  target = entry;
  query.blur();
  show("guide");
  render();
}

function openSearch(): void {
  show("search");
  query.value = "";
  renderMatches();
  query.focus();
}

// Wiring

$("start").onclick = () => void start();
$("skip").onclick = () => {
  skipped = true;
  proceed();
};
$("align-cancel").onclick = () => {
  waiting = null;
  render();
};
$("realign").onclick = () => {
  starsListed = "";
  show("align");
  render();
};
$("change").onclick = openSearch;
query.oninput = renderMatches;
query.onkeydown = (event) => {
  const [first] = findTargets(query.value, 1);
  if (event.key === "Enter" && first) choose(first);
};
document.addEventListener("visibilitychange", () => {
  if (screenShown === "welcome") return;
  tracker.restartSensors();
  worker?.postMessage({ type: "reset" } satisfies ToWorker);
  // Safari may close a hidden page without another event, and that is not a crash.
  store.set(RUNNING_KEY, document.hidden ? null : "yes");
  if (document.hidden) return;
  void keepAwake();
  void video.play().catch(() => {});
});
addEventListener("pagehide", () => store.set(RUNNING_KEY, null));
setInterval(render, 100);
