import "../offline/register";
import type { Place } from "../sky";
import type { Mat3, Pixel, Vec3 } from "../types";
import { MAX_ALIGN_ALTITUDE, MAX_TILT } from "./alignment";
import { constellationFigures } from "./constellations";
import { pick, SkyRenderer, TOUCH_RADIUS, type DrawnObject } from "./draw";
import { magneticDeclination } from "./magnetic";
import { apply, DEG, transpose, wrap } from "./math";
import { Pointing, type Mark, type OrientationReading } from "./pointing";
import { clampFov, dragLevel, earthAngles, guideTo, levelCamera, unprojectView, viewScale, type View } from "./projection";
import type { SkyObject } from "./sky-data";
import { SensorLog } from "./sensor-log";
import { earthFromPhone, possibleHeadings } from "./sensors";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("sky");
const renderer = new SkyRenderer(canvas.getContext("2d", { alpha: false })!);
const pointing = new Pointing();
const log = new SensorLog();
const view: View = { width: 1, height: 1, fov: 65 * DEG };

// Loaded apart from the page, because the catalogs are large.
const loading = Promise.all([import("./sky-data"), import("../sky/credits"), import("../solver/stars")]);
loading.catch(() => {}); // Reported by start().

interface Sky {
  data: typeof import("./sky-data");
  stars: SkyObject[];
  deepSky: SkyObject[];
}
let sky: Sky | null = null;
let place: Place | null = null;
let declination = 0;
let bodies: SkyObject[] = [];
let earthFromSky: Mat3 | null = null;
let bodiesAt = -Infinity;
let frameAt = -Infinity;

/** Following the phone, or moved by hand. */
let following = false;
let hand = { az: 180 * DEG, alt: 35 * DEG };
let camera: Mat3 = levelCamera(hand.az, hand.alt);
let drawn: DrawnObject[] = [];
let selected: SkyObject | null = null;
/** Pointing an arrow at the selected object until it reaches the ring. */
let guiding = false;
let alignedOn = "";
let mark: Mark | null = null;
let aligning = false;

// --- Sensors ---

function screenAngle(): number {
  const old = (window as { orientation?: number }).orientation;
  return (((screen.orientation?.angle ?? old ?? 0) % 360) + 360) % 360;
}

type SafariOrientationEvent = DeviceOrientationEvent & { webkitCompassHeading?: number | null; webkitCompassAccuracy?: number | null };

function onOrientation(event: DeviceOrientationEvent): void {
  const { alpha, beta, gamma, absolute, webkitCompassHeading, webkitCompassAccuracy } = event as SafariOrientationEvent;
  if (alpha === null || beta === null || gamma === null || !place) return;
  let magnetic = webkitCompassHeading ?? null;
  // Elsewhere, an absolute alpha is itself measured from north.
  if (magnetic === null && absolute) magnetic = possibleHeadings(earthFromPhone(alpha, beta, gamma)).untilted / DEG;
  const reading: OrientationReading = {
    time: performance.now(),
    alpha,
    beta,
    gamma,
    heading: magnetic === null ? null : magnetic + declination / DEG,
    accuracy: webkitCompassAccuracy ?? null,
  };
  pointing.add(reading);
  log.add(reading, pointing.north.state === "found" ? pointing.north.yaw : null);
}

let listening = false;
function listen(): void {
  if (listening) return;
  listening = true;
  const name = "ondeviceorientationabsolute" in window ? "deviceorientationabsolute" : "deviceorientation";
  window.addEventListener(name as "deviceorientation", onOrientation);
}

/** Must run directly inside a tap, or Safari refuses. */
async function askForMotion(): Promise<boolean> {
  if (!("DeviceOrientationEvent" in window)) return false;
  const { requestPermission } = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
  if (requestPermission) {
    try {
      if ((await requestPermission.call(DeviceOrientationEvent)) !== "granted") return false;
    } catch {
      return false;
    }
  }
  listen();
  return true;
}

function askForPlace(): Promise<Place | null> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude * DEG, lon: coords.longitude * DEG }),
      () => resolve(null),
      { timeout: 20000, maximumAge: 3600000 },
    );
  });
}

// --- Start ---

const NO_MOTION = "No motion sensors, so drag to look around.";
const MOTION_OFF =
  "Motion access is off, so drag to look around. If Safari does not ask again, close this tab, quit Safari and reopen the page.";
let motionProblem = "";

$("start-button").addEventListener("click", async () => {
  const button = $<HTMLButtonElement>("start-button");
  const motion = askForMotion();
  button.disabled = true;
  $("start-message").textContent = "Waiting for permission and location…";
  motionProblem = (await motion) ? "" : MOTION_OFF;
  const found = place ?? (await askForPlace());
  button.disabled = false;
  if (found) return start(found);
  $("start-message").textContent = "";
  openPlace("Your location is not available. Enter it below.");
});

// --- Location ---

function openPlace(message = ""): void {
  setText("place-message", message);
  const shown = (radians: number) => String(Number((radians / DEG).toFixed(4)));
  $<HTMLInputElement>("lat").value = place ? shown(place.lat) : "";
  $<HTMLInputElement>("lon").value = place ? shown(place.lon) : "";
  $("place-panel").hidden = false;
}

/** Goes up when the panel closes, so a location that arrives late is ignored. */
let placeRequest = 0;
function closePlace(): void {
  placeRequest++;
  $<HTMLButtonElement>("locate").disabled = false;
  $("place-panel").hidden = true;
}

$("change-place").addEventListener("click", () => openPlace());
$("place-cancel").addEventListener("click", closePlace);

$("locate").addEventListener("click", async () => {
  const request = ++placeRequest;
  $<HTMLButtonElement>("locate").disabled = true;
  setText("place-message", "Finding your location…");
  const found = await askForPlace();
  if (request !== placeRequest) return;
  $<HTMLButtonElement>("locate").disabled = false;
  if (found) return start(found);
  setText("place-message", "Your location is not available. Check that Safari may use it, or enter it below.");
});

$("place-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const read = (id: string) => {
    const text = $<HTMLInputElement>(id).value.trim().replace(",", ".").replace("−", "-");
    return text === "" ? NaN : Number(text);
  };
  const lat = read("lat");
  const lon = read("lon");
  if (!(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) {
    setText("place-message", "Latitude goes from -90 to 90 and longitude from -180 to 180.");
    return;
  }
  void start({ lat: lat * DEG, lon: lon * DEG });
});

/** Also called with a new location later on. */
async function start(at: Place): Promise<void> {
  const say = (text: string) => ["start-message", "place-message"].forEach((id) => setText(id, text));
  say("Loading the sky…");
  try {
    const [data, { DATA_CREDITS }, { catalogStars }] = await loading;
    sky ??= { data, stars: data.buildStars(new Date(), catalogStars()), deepSky: data.buildDeepSky() };
    showCredits(DATA_CREDITS);
  } catch {
    say("The star catalog did not load. Reload the page while online.");
    return;
  }
  const before = declination;
  declination = magneticDeclination(at, new Date());
  if (place) {
    // North was found with the old declination.
    pointing.north.yaw = wrap(pointing.north.yaw - (declination - before));
    // The alignment put a star where it stood at the old location.
    if (Math.hypot(at.lat - place.lat, wrap(at.lon - place.lon) * Math.cos(at.lat)) > 0.5 * DEG) pointing.resetAlignment();
  }
  place = at;
  bodiesAt = frameAt = -Infinity;
  say("");
  closePlace();
  if (running) return;
  following = !motionProblem;
  $("start").hidden = true;
  $("hud").hidden = false;
  keepAwake();
  running = true;
  requestAnimationFrame(frame);
  setTimeout(() => {
    if (following && log.readings === 0) {
      motionProblem = NO_MOTION;
      following = false;
    }
  }, 2500);
}

function keepAwake(): void {
  // Refused in low power mode, for example. The page works without it.
  navigator.wakeLock?.request("screen").catch(() => {});
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) pointing.restart();
  else if (place) keepAwake();
});

// --- Drawing ---

function resize(): void {
  const { clientWidth, clientHeight } = canvas;
  const ratio = Math.min(3, devicePixelRatio || 1);
  if (view.width === clientWidth && view.height === clientHeight && canvas.width === Math.round(clientWidth * ratio)) return;
  view.width = clientWidth;
  view.height = clientHeight;
  canvas.width = Math.round(clientWidth * ratio);
  canvas.height = Math.round(clientHeight * ratio);
  canvas.getContext("2d")!.setTransform(ratio, 0, 0, ratio, 0, 0);
}

/** Following the phone without knowing where north is, so any name would be a wrong one. */
const lost = () => following && pointing.state === "none";

/** Pixels. */
const RING = 26;

let running = false;
let textAt = 0;

function frame(now: number): void {
  requestAnimationFrame(frame);
  if (!sky || !place) return;
  resize();
  if (now - bodiesAt > 5000) {
    bodiesAt = now;
    bodies = sky.data.buildBodies(new Date(), place);
    if (selected) selected = bodies.find((b) => b.id === selected!.id) ?? selected;
  }
  if (now - frameAt > 1000) {
    frameAt = now;
    earthFromSky = sky.data.earthFromSky(place, new Date());
  }
  camera = (following && pointing.cameraFromEarth(screenAngle())) || levelCamera(hand.az, hand.alt);
  if (guiding && selected && !lost()) {
    const { angle } = guideTo(apply(camera, apply(earthFromSky!, selected.vector)));
    if (angle < Math.max(1 * DEG, RING / viewScale(view))) guiding = false;
  }
  const result = renderer.draw({
    view, cameraFromEarth: camera, earthFromSky: earthFromSky!, stars: sky.stars, deepSky: sky.deepSky, bodies,
    figures: constellationFigures(), selected, guiding, named: !lost() || aligning,
  });
  drawn = result.drawn;
  // Names that change with every frame can't be read.
  if (now - textAt > 150) {
    textAt = now;
    describe(result.center?.object ?? null);
  }
}

// --- Text ---

const DIRECTIONS = [
  "north", "north-northeast", "northeast", "east-northeast", "east", "east-southeast", "southeast", "south-southeast",
  "south", "south-southwest", "southwest", "west-southwest", "west", "west-northwest", "northwest", "north-northwest",
];

function whereIs(earth: Vec3): string {
  const { az, alt } = earthAngles(earth);
  const degrees = Math.round(alt / DEG);
  if (degrees < 0) return "below the horizon";
  if (degrees > 85) return "almost straight up";
  return `${degrees}° up in the ${DIRECTIONS[Math.round(az / (22.5 * DEG)) % 16]}`;
}

function shortWhere(earth: Vec3): string {
  const { az, alt } = earthAngles(earth);
  return `${Math.round(alt / DEG)}° ${["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(az / (45 * DEG)) % 8]}`;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function setText(id: string, text: string): void {
  const element = $(id);
  if (element.textContent !== text) element.textContent = text;
}

function facts(object: SkyObject): string {
  const constellation = `in ${sky!.data.constellationOf(object.vector)}`;
  const magnitude = object.magnitude === null ? "" : `, magnitude ${object.magnitude.toFixed(1)}`;
  if (object.kind === "constellation") return "Constellation";
  if (object.kind === "sun") return `${capital(constellation)}. Never look at it directly or through a telescope.`;
  if (object.kind === "moon") return `${Math.round(object.illuminated! * 100)}% lit, ${constellation}${magnitude}`;
  return `${capital(object.type)} ${constellation}${magnitude}`;
}

function describe(center: SkyObject | null): void {
  const object = selected ?? center;
  const middle = apply(transpose(camera), [0, 0, 1]);
  const inSky = apply(transpose(earthFromSky!), middle);
  if (object) {
    setText("object", object.title);
    setText("facts", facts(object));
    setText("where", capital(whereIs(apply(earthFromSky!, object.vector))));
  } else if (lost()) {
    setText("object", "Finding north…");
    setText("facts", "Names appear once the direction is known.");
    setText("where", `Looking ${Math.round(earthAngles(middle).alt / DEG)}° up`);
  } else {
    setText("object", sky!.data.constellationOf(inSky));
    setText("facts", "Constellation. Nothing bright in the ring.");
    setText("where", `Looking ${whereIs(middle)}`);
  }
  $("follow").setAttribute("aria-checked", String(following));
  $<HTMLButtonElement>("align").disabled = !following;
  setText("status", statusText());
  if (!$("details").hidden) setText("report", report());
}

function statusText(): string {
  if (!following) return motionProblem || "Moved by hand. Not following the phone.";
  if (log.readings === 0) return "Waiting for the motion sensors…";
  const { state, north } = pointing;
  const error = north.accuracy === null ? "" : ` Compass error about ±${Math.round(north.accuracy / DEG)}°.`;
  switch (state) {
    case "none":
      return "Can’t tell where north is. Hold the phone flat for a moment, screen up.";
    case "guess":
      return "Direction is a rough guess. Hold the phone flat for a moment, screen up.";
    case "compass":
      return `Direction is approximate.${error} Align for correct names.`;
    case "stale":
      return `The sensors restarted, so direction is approximate again.${error} Align again.`;
    case "aligned": {
      const minutes = Math.floor((performance.now() - pointing.alignedAt!) / 60000);
      const drift = Math.abs(pointing.driftSinceAligned ?? 0) / DEG;
      if (drift > 15) return `The compass has moved ${Math.round(drift)}° since you aligned. Check, and align again.`;
      return `Aligned ${alignedOn}${minutes ? `, ${minutes} min ago` : ""}`;
    }
  }
}

function report(): string {
  const { north, state, driftSinceAligned } = pointing;
  return [
    `Direction: ${state}, compass: ${north.state}`,
    `Last good compass reading: ${north.lastFound === null ? "never" : `${Math.round((performance.now() - north.lastFound) / 1000)} s ago`}`,
    `Compass change since aligning: ${driftSinceAligned === null ? "unknown" : `${(driftSinceAligned / DEG).toFixed(1)}°`}`,
    `Screen angle: ${screenAngle()}, from ${screen.orientation ? "screen.orientation" : "window.orientation"}`,
    `Event: ${"ondeviceorientationabsolute" in window ? "deviceorientationabsolute" : "deviceorientation"}`,
    ...log.lines(),
    navigator.userAgent,
  ].join("\n");
}

function showCredits(credits: readonly { text: string; source: string; license: string | null }[]): void {
  const all = [
    ...credits,
    {
      text: "Constellation lines adapted from ConstellationLines by Marc van der Sluys, CC BY 4.0",
      source: "https://github.com/MarcvdSluys/ConstellationLines",
      license: "https://creativecommons.org/licenses/by/4.0/",
    },
    {
      text: "World Magnetic Model 2025 by NOAA NCEI and the British Geological Survey, not subject to copyright",
      source: "https://www.ncei.noaa.gov/products/world-magnetic-model",
      license: null,
    },
  ];
  $("credits").replaceChildren(
    ...all.map(({ text, source, license }) => {
      const item = document.createElement("li");
      item.append(`${text} `, link("Source", source));
      if (license) item.append(" ", link("License", license));
      return item;
    }),
  );
}

function link(text: string, href: string): HTMLAnchorElement {
  const a = document.createElement("a");
  Object.assign(a, { textContent: text, href });
  return a;
}

// --- Touch ---

const fingers = new Map<number, Pixel>();
let press: { x: number; y: number; moved: boolean; target: Vec3 } | null = null;

const at = (event: PointerEvent): Pixel => ({ x: event.offsetX, y: event.offsetY });
const spread = () => {
  const [a, b] = [...fingers.values()];
  return Math.hypot(a!.x - b!.x, a!.y - b!.y);
};

canvas.addEventListener("pointerdown", (event) => {
  canvas.setPointerCapture(event.pointerId);
  const pixel = at(event);
  fingers.set(event.pointerId, pixel);
  press = fingers.size === 1 ? { ...pixel, moved: false, target: apply(transpose(camera), unprojectView(view, pixel)) } : null;
});

canvas.addEventListener("pointermove", (event) => {
  const last = fingers.get(event.pointerId);
  if (!last) return;
  const pixel = at(event);
  if (fingers.size === 2) {
    const before = spread();
    fingers.set(event.pointerId, pixel);
    view.fov = clampFov((view.fov * before) / Math.max(1, spread()));
    return;
  }
  if (!press) return void fingers.set(event.pointerId, pixel);
  if (!press.moved && Math.hypot(pixel.x - press.x, pixel.y - press.y) < 8) return;
  press.moved = true;
  fingers.set(event.pointerId, pixel);
  if (!following) hand = dragLevel(view, hand, pixel.x - last.x, pixel.y - last.y);
  else if (aligning && !mark) {
    pointing.alignDrag(press.target, unprojectView(view, pixel), screenAngle());
    alignedOn = "by dragging";
  }
});

const lift = (event: PointerEvent) => {
  fingers.delete(event.pointerId);
  if (event.type === "pointerup" && press && !press.moved && !lost()) {
    guiding = false;
    selected = pick(drawn, press.x, press.y, TOUCH_RADIUS)?.object ?? null;
    if (selected && !aligning) showCard(true);
  }
  press = null;
};
canvas.addEventListener("pointerup", lift);
canvas.addEventListener("pointercancel", lift);
canvas.addEventListener("wheel", (event) => {
  event.preventDefault();
  view.fov = clampFov(view.fov * Math.exp(event.deltaY / 500));
}, { passive: false });
// Safari zooms the page on a pinch despite the viewport settings.
document.addEventListener("gesturestart", (event) => event.preventDefault());

/** Closed, the card stays closed until an object is tapped or the button brings it back. */
function showCard(open: boolean): void {
  $("card").hidden = !open;
  $("show-card").hidden = open;
}

$("close-card").addEventListener("click", () => {
  selected = null;
  guiding = false;
  showCard(false);
});
$("show-card").addEventListener("click", () => showCard(true));

$("follow").addEventListener("click", async () => {
  if (following) {
    const { az, alt } = earthAngles(apply(transpose(camera), [0, 0, 1]));
    hand = { az, alt };
    following = false;
    return;
  }
  if (!(await askForMotion())) return void (motionProblem = MOTION_OFF);
  if (log.readings === 0) await new Promise((resolve) => setTimeout(resolve, 1000));
  if (log.readings === 0) return void (motionProblem = NO_MOTION);
  motionProblem = "";
  following = true;
});

// --- Search ---

const query = $<HTMLInputElement>("query");
let found: SkyObject[] = [];

function showSearch(open: boolean): void {
  $("search-panel").hidden = !open;
  if (!open) return query.blur();
  query.value = "";
  renderFound();
  // Only opens the keyboard when called straight from a tap.
  query.focus();
}

function renderFound(): void {
  if (!sky || !earthFromSky) return;
  const text = query.value.trim();
  const toEarth = (o: SkyObject) => apply(earthFromSky!, o.vector);
  // Before anything is typed, offer what is easiest to find.
  found = text ? sky.data.searchSky(text, bodies, new Date()) : bodies.filter((o) => o.kind !== "sun" && toEarth(o)[2] > 0 && o.magnitude! < 6);
  setText("found-title", text ? (found.length ? "" : "Nothing found.") : found.length ? "Up now" : "");
  $("found").replaceChildren(
    ...found.map((object) => {
      const button = document.createElement("button");
      button.type = "button";
      const where = document.createElement("span");
      const earth = toEarth(object);
      where.textContent = earth[2] > 0 ? shortWhere(earth) : "not up";
      button.append(object.title, where);
      button.addEventListener("click", () => goTo(object));
      return button;
    }),
  );
}

/** Moves the view there, or shows the way when the view is tied to the phone. */
function goTo(object: SkyObject): void {
  showSearch(false);
  selected = object;
  showCard(true);
  guiding = following;
  if (following) return;
  const { az, alt } = earthAngles(apply(earthFromSky!, object.vector));
  hand = { az, alt };
}

$("search").addEventListener("click", () => showSearch(true));
$("search-cancel").addEventListener("click", () => showSearch(false));
query.addEventListener("input", renderFound);
$("search-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (found[0] && query.value.trim()) goTo(found[0]);
});

// --- Align ---

const HELP =
  "Cover a bright star or planet you know with the middle of the phone, held square to your line of sight. Then tap Mark. Or drag the sky into place.";

function showAlign(open: boolean): void {
  aligning = open;
  mark = null;
  selected = null;
  guiding = false;
  $("align-panel").hidden = !open;
  $("bottom").hidden = open;
  $("hud").classList.toggle("aligning", open);
  $("candidates").replaceChildren();
  $("mark").hidden = false;
  setText("align-help", HELP);
}

$("align").addEventListener("click", () => showAlign(true));
$("align-done").addEventListener("click", () => showAlign(false));
$("reset").addEventListener("click", () => {
  pointing.resetAlignment();
  showAlign(true);
  setText("align-help", `Alignment removed. ${HELP}`);
});

$("mark").addEventListener("click", () => {
  const marked = pointing.mark();
  if (!marked || !sky || !earthFromSky) return;
  mark = marked;
  const skyThen = earthFromSky; // The sky moves on while the user reads the list.
  const altitude = pointing.markAltitude(mark);
  if (altitude > MAX_ALIGN_ALTITUDE) {
    mark = null;
    return setText("align-help", "That is too close to straight up to find a direction from. Pick something lower.");
  }
  const toEarth = (v: Vec3) => apply(skyThen, v);
  const aim = apply(transpose(camera), [0, 0, 1]);
  const names = sky.data.alignmentCandidates([...bodies, ...sky.stars], toEarth, aim, altitude, MAX_TILT);
  if (!names.length) {
    mark = null;
    return setText("align-help", `Nothing bright is ${Math.round(altitude / DEG)}° up right now. Try another star.`);
  }
  setText("align-help", "Which one was it? You can lower the phone now.");
  $("mark").hidden = true;
  $("candidates").replaceChildren(
    ...names.slice(0, 20).map((object) => {
      const button = document.createElement("button");
      const where = document.createElement("span");
      where.textContent = shortWhere(toEarth(object.vector));
      button.append(object.label, where);
      button.addEventListener("click", () => {
        const result = pointing.alignMark(mark!, toEarth(object.vector));
        if (result.ok) {
          alignedOn = `on ${object.label}`;
          return showAlign(false);
        }
        showAlign(true);
        setText("align-help", "The sensors restarted in between. Cover the star and tap Mark again.");
      });
      return button;
    }),
  );
});

// --- Details ---

$("status").addEventListener("click", () => {
  setText("report", report());
  $("details").hidden = false;
});
$("details-close").addEventListener("click", () => ($("details").hidden = true));
$("copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(report());
    setText("copy", "Copied");
  } catch {
    setText("copy", "Copy failed");
  }
  setTimeout(() => setText("copy", "Copy"), 2000);
});
