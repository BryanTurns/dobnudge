import type { LevelStats } from "./luminance";
import type { StackResult } from "./run";

/**
 * For telescope mode. On synthetic images the star solver solves at least 99% with 15 real stars and
 * about 92% with 8, then drops off quickly. Provisional until it has been tried on real iPhone video.
 */
export const ENOUGH_STARS = 15;
export const FEWEST_STARS = 8;

export type VerdictKind = "enough" | "borderline" | "unproven" | "too-few";

export interface Verdict {
  kind: VerdictKind;
  title: string;
  detail: string;
}

export function judge(result: StackResult | undefined): Verdict {
  if (!result || result.blocks === 0) {
    return { kind: "unproven", title: "No answer", detail: "The run was too short to compare two halves of the frames." };
  }
  const total = result.stars.length;
  const moving = result.stars.filter((s) => s.origin === "sky").length;
  if (total < FEWEST_STARS) {
    return { kind: "too-few", title: "Probably not enough for telescope mode", detail: `Fewer than ${FEWEST_STARS} stars were confirmed.` };
  }
  if (result.chanceMatches >= 2) {
    return {
      kind: "unproven",
      title: "Can't trust this count",
      detail: `About ${Math.round(result.chanceMatches)} matches could be luck. Something in view, such as leaves, looks like many small stars.`,
    };
  }
  if (moving < FEWEST_STARS) {
    return {
      kind: "unproven",
      title: "Not proven yet",
      detail: `Only ${moving} of ${total} spots could be shown to drift with the sky. The rest could be hot pixels or lights. Use a longer run.`,
    };
  }
  if (moving < ENOUGH_STARS) {
    return { kind: "borderline", title: "Borderline for telescope mode", detail: `${moving} stars drifted with the sky. The goal is ${ENOUGH_STARS}.` };
  }
  return { kind: "enough", title: "Probably enough for telescope mode", detail: `${moving} stars drifted with the sky. The goal is ${ENOUGH_STARS}.` };
}

export type ClippingKind = "clipped" | "partly" | "rounded" | "clear";

/** Says whether the video has already thrown away the faint stars. */
export function judgeClipping(levels: LevelStats): { kind: ClippingKind; title: string; detail: string } {
  const percent = `${(levels.blackFraction * 100).toFixed(levels.blackFraction < 0.1 ? 1 : 0)}%`;
  if (levels.blackFraction >= 0.5) {
    return {
      kind: "clipped",
      title: "Faint stars are being lost",
      detail: `${percent} of the picture is pure black. Stars too faint to rise above black are gone, and stacking can't bring them back.`,
    };
  }
  if (levels.temporalNoise < 0.3) {
    return {
      kind: "rounded",
      title: "Faint stars are probably being lost",
      detail: `The picture hardly changes between frames (${levels.temporalNoise.toFixed(2)} of a brightness step). Stars fainter than one step get rounded away, and stacking can't bring them back.`,
    };
  }
  if (levels.blackFraction >= 0.05) {
    return {
      kind: "partly",
      title: "Some faint stars may be lost",
      detail: `${percent} of the picture is pure black. If that is more than the trees or tube in view, the dark sky is being cut off.`,
    };
  }
  return {
    kind: "clear",
    title: "The sky is above black",
    detail: `Only ${percent} of the picture is pure black, and it varies from frame to frame, so longer stacks can show fainter stars.`,
  };
}

/** How much the noise fell compared with one frame, and how much it should have. */
export function noiseGain(single: StackResult, stack: StackResult): { measured: number; ideal: number } {
  return { measured: stack.noise > 0 ? single.noise / stack.noise : 1, ideal: Math.sqrt(stack.frames) };
}
