export interface LabelRequest {
  key: string;
  text: string;
  /** The point it belongs to. */
  x: number;
  y: number;
  /** Clear space between the point and the text. */
  gap: number;
  width: number;
  height: number;
  /** Lower goes first. */
  priority: number;
  /** Centered on the point instead of beside it. */
  centered?: boolean;
}

export interface PlacedLabel extends LabelRequest {
  /** Left edge and vertical middle of the text. */
  left: number;
  middle: number;
}

const PADDING = 5;
/** Labels already on screen go before slightly more important new ones, so they don't flicker. */
const KEEP = 0.6;

/** Places the most important labels that fit without overlapping. */
export function placeLabels(
  requests: readonly LabelRequest[],
  screen: { width: number; height: number },
  limit: number,
  previous: ReadonlySet<string> = new Set(),
): PlacedLabel[] {
  const rank = (r: LabelRequest) => r.priority - (previous.has(r.key) ? KEEP : 0);
  const placed: PlacedLabel[] = [];
  for (const r of [...requests].sort((a, b) => rank(a) - rank(b))) {
    if (placed.length >= limit) break;
    const spots = r.centered
      ? [[r.x - r.width / 2, r.y]]
      : [
          [r.x + r.gap, r.y],
          [r.x - r.gap - r.width, r.y],
          [r.x - r.width / 2, r.y + r.gap + r.height / 2],
          [r.x - r.width / 2, r.y - r.gap - r.height / 2],
        ];
    for (const [left = 0, middle = 0] of spots) {
      if (left < 2 || left + r.width > screen.width - 2 || middle < r.height / 2 || middle > screen.height - r.height / 2) continue;
      const clear = placed.every(
        (p) =>
          left > p.left + p.width + PADDING ||
          left + r.width + PADDING < p.left ||
          Math.abs(middle - p.middle) > (r.height + p.height) / 2 + PADDING / 2,
      );
      if (!clear) continue;
      placed.push({ ...r, left, middle });
      break;
    }
  }
  return placed;
}
