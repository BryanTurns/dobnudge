/** What the camera says it can do. No DOM access: the page passes in what the browser reported. */

type Values = Record<string, unknown>;

export type Control =
  | { name: string; label: string; kind: "range"; min: number; max: number; step: number; value: number | null }
  | { name: string; label: string; kind: "choice"; options: string[]; value: string | null }
  | { name: string; label: string; kind: "unavailable"; reason: string };

const KNOWN: [name: string, label: string][] = [
  ["frameRate", "Frame rate"],
  ["exposureMode", "Exposure mode"],
  ["exposureTime", "Exposure time"],
  ["exposureCompensation", "Exposure compensation"],
  ["iso", "ISO"],
  ["focusMode", "Focus mode"],
  ["focusDistance", "Focus distance"],
  ["zoom", "Zoom"],
  ["whiteBalanceMode", "White balance"],
  ["colorTemperature", "Color temperature"],
  ["brightness", "Brightness"],
  ["contrast", "Contrast"],
  ["saturation", "Saturation"],
  ["sharpness", "Sharpness"],
];

/** Settings that only work once their mode is manual. */
const MODE_OF: Record<string, string> = {
  exposureTime: "exposureMode",
  iso: "exposureMode",
  focusDistance: "focusMode",
  colorTemperature: "whiteBalanceMode",
};

export function listControls(capabilities: Values | null, settings: Values): Control[] {
  return KNOWN.map(([name, label]) => {
    const unavailable = (reason: string): Control => ({ name, label, kind: "unavailable", reason });
    if (!capabilities) return unavailable("this browser doesn't report camera controls");
    const reported = capabilities[name];
    if (reported === undefined || reported === null) return unavailable("not reported by this browser");
    const current = settings[name];
    if (Array.isArray(reported)) {
      const options = reported.map(String);
      if (options.length < 2) return unavailable(options.length ? `only "${options[0]}" is offered` : "no choices reported");
      return { name, label, kind: "choice", options, value: typeof current === "string" ? current : null };
    }
    const { min, max, step } = reported as { min?: number; max?: number; step?: number };
    if (typeof min !== "number" || typeof max !== "number" || !(max > min)) {
      return unavailable(`reported without a usable range (${JSON.stringify(reported)})`);
    }
    const value = typeof current === "number" ? current : null;
    return { name, label, kind: "range", min, max, step: step || (max - min) / 100, value };
  });
}

/** The constraints for one change, including switching its mode to manual where that is offered. */
export function constraintsFor(name: string, value: number | string, capabilities: Values | null): Values {
  const mode = MODE_OF[name];
  const modes = mode ? capabilities?.[mode] : undefined;
  return {
    ...(mode && Array.isArray(modes) && modes.includes("manual") ? { [mode]: { ideal: "manual" } } : {}),
    [name]: { ideal: value },
  };
}

export function tookEffect(wanted: number | string, actual: unknown, step = 0): boolean {
  if (typeof wanted === "string") return actual === wanted;
  return typeof actual === "number" && Math.abs(actual - wanted) <= Math.max(step, Math.abs(wanted) * 0.02, 1e-6);
}

/** Removes the random IDs browsers give to cameras. */
export function withoutIds(values: Values | null): Values | null {
  if (!values) return null;
  const { deviceId: _device, groupId: _group, ...rest } = values;
  return rest;
}

/** Picks the plain 1x rear camera by its label. Returns null when the labels don't say. */
export function chooseLens<T extends { label: string }>(cameras: readonly T[]): T | null {
  const score = ({ label }: T) => {
    if (/front|user|facetime/i.test(label)) return -1;
    if (/^back camera$/i.test(label)) return 4;
    if (!/back|rear|environment/i.test(label)) return 0;
    if (/ultra|tele|macro|depth|desk/i.test(label)) return 1;
    return /dual|triple/i.test(label) ? 2 : 3;
  };
  const best = [...cameras].sort((a, b) => score(b) - score(a))[0];
  return best && score(best) > 0 ? best : null;
}

export function describeCameraError(error: unknown): string {
  const name = error instanceof Error || (typeof error === "object" && error) ? String((error as { name?: unknown }).name) : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Camera access was denied. In Safari, open the page menu beside the address, choose Website Settings, set Camera to Allow, then reload.";
    case "NotFoundError":
      return "No camera was found on this device.";
    case "NotReadableError":
    case "AbortError":
      return "The camera is busy or failed to start. Close other apps that use it, then try again.";
    case "OverconstrainedError":
      return "The camera doesn't offer this lens or resolution. Pick another one, then try again.";
    default:
      return `The camera didn't start. ${error instanceof Error ? error.message : String(error)}`;
  }
}

/** Frame rates worth trying for a brighter picture: fewer frames may allow longer exposures. */
export function slowerRates(capabilities: Values | null, current: number | undefined): number[] {
  const range = capabilities?.["frameRate"] as { min?: number; max?: number } | undefined;
  if (typeof range?.min !== "number" || typeof range.max !== "number") return [];
  const top = Math.min(range.max, current ?? range.max);
  const rates = [15, 5, Math.max(1, Math.ceil(range.min))];
  return [...new Set(rates)].filter((r) => r >= range.min! && r < top * 0.9);
}

/** The brightest rate wins, but only if it clearly beats the first one listed. */
export function brightestRate(samples: readonly { rate: number; level: number }[]): number | null {
  const first = samples[0];
  if (!first) return null;
  let best = first;
  for (const s of samples) if (s.level > Math.max(best.level * 1.15, first.level + 0.0001)) best = s;
  return best.rate;
}
