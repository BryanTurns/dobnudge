import type { Mat3, Vec3 } from "../types";
import type { ConstellationFigure } from "./constellations";
import { placeLabels, type LabelRequest } from "./labels";
import { apply, DEG, multiply } from "./math";
import { earthVector, guideTo, projectView, viewScale, type View } from "./projection";
import type { SkyObject } from "./sky-data";

export interface Scene {
  view: View;
  /** Earth axes (east, north, up) to camera axes. */
  cameraFromEarth: Mat3;
  /** J2000 to earth axes. */
  earthFromSky: Mat3;
  /** Brightest first. */
  stars: readonly SkyObject[];
  deepSky: readonly SkyObject[];
  bodies: readonly SkyObject[];
  figures: readonly ConstellationFigure[];
  selected: SkyObject | null;
  /** Draw an arrow toward the selected object. */
  guiding: boolean;
  /** False while the direction is unknown, when every name would be on the wrong thing. */
  named: boolean;
}

export interface DrawnObject {
  object: SkyObject;
  x: number;
  y: number;
}

/** An object drawn within this many pixels of the center is named as the one in the middle. */
export const CENTER_RADIUS = 60;
export const TOUCH_RADIUS = 40;

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const FONT = "system-ui, sans-serif";

/** Faintest star drawn. Zooming in shows more. */
export function starLimit(fov: number): number {
  return Math.max(4.6, Math.min(6.5, 5.2 + 2.2 * Math.log2((60 * DEG) / fov)));
}

export function deepSkyLimit(fov: number): number {
  return Math.max(5, Math.min(10, 7 + 2 * Math.log2((60 * DEG) / fov)));
}

/** The best match near a point: close, and preferably bright. */
export function pick(drawn: readonly DrawnObject[], x: number, y: number, radius: number): DrawnObject | null {
  let best: DrawnObject | null = null;
  let bestScore = Infinity;
  for (const d of drawn) {
    const distance = Math.hypot(d.x - x, d.y - y);
    if (distance > radius) continue;
    const faintness = (d.object.magnitude ?? 6) + (d.object.kind === "deep-sky" ? 1 : 0) + (d.object.label ? 0 : 2);
    const score = distance + 5 * Math.max(-1, faintness);
    if (score < bestScore) [best, bestScore] = [d, score];
  }
  return best;
}

export class SkyRenderer {
  private labelled = new Set<string>();
  private widths = new Map<string, number>();

  constructor(private readonly ctx: CanvasRenderingContext2D) {}

  /** Draws in CSS pixels. Returns what is on screen and what is in the middle. */
  draw(scene: Scene): { drawn: DrawnObject[]; center: DrawnObject | null } {
    const { ctx } = this;
    const { view, cameraFromEarth, earthFromSky } = scene;
    const { width, height } = view;
    const cameraFromSky = multiply(cameraFromEarth, earthFromSky);
    const up: Vec3 = [earthFromSky[6], earthFromSky[7], earthFromSky[8]];
    const isUp = (v: Vec3) => up[0] * v[0] + up[1] * v[1] + up[2] * v[2] > 0;
    const place = (m: Mat3, v: Vec3) => projectView(view, apply(m, v));
    const onScreen = (x: number, y: number, margin = 0) => x > -margin && x < width + margin && y > -margin && y < height + margin;
    const labels: LabelRequest[] = [];
    const drawn: DrawnObject[] = [];

    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, width, height);
    this.ground(scene);

    // Constellations
    ctx.lineWidth = 1;
    for (const dim of [true, false]) {
      ctx.strokeStyle = dim ? "#360505" : "#7a1616";
      ctx.beginPath();
      for (const figure of scene.figures) {
        for (const [a, b] of figure.lines) {
          if ((isUp(a) && isUp(b)) === dim) continue;
          const p = place(cameraFromSky, a);
          const q = p && place(cameraFromSky, b);
          if (!p || !q || (!onScreen(p.x, p.y, 200) && !onScreen(q.x, q.y, 200))) continue;
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(q.x, q.y);
        }
      }
      ctx.stroke();
    }
    for (const { id, name, anchors } of scene.figures) {
      anchors.forEach((anchor, i) => {
        const p = isUp(anchor) && place(cameraFromSky, anchor);
        if (!p || !onScreen(p.x, p.y)) return;
        const off = Math.hypot(p.x - width / 2, p.y - height / 2) / Math.max(width, height);
        labels.push(this.label(`constellation ${id}${i}`, name.toUpperCase(), p.x, p.y, 0, 12, 1.6 + 2 * off, true));
      });
    }

    // Stars
    const limit = starLimit(view.fov);
    for (const object of scene.stars) {
      const magnitude = object.magnitude!;
      if (magnitude > limit) break;
      const p = place(cameraFromSky, object.vector);
      if (!p || !onScreen(p.x, p.y, 5)) continue;
      const above = isUp(object.vector);
      const radius = Math.max(0.7, Math.min(6, 0.8 + 0.85 * (limit - magnitude) ** 0.95));
      this.dot(p.x, p.y, radius, above ? (magnitude < 1.5 ? "#ff7a66" : magnitude < 3.5 ? "#ff4433" : "#c22a20") : "#4a0b0b");
      drawn.push({ object, ...p });
      if (object.label && above) labels.push(this.label(object.id, object.label, p.x, p.y, radius + 5, 14, magnitude));
    }

    // Deep-sky objects
    const deepLimit = deepSkyLimit(view.fov);
    ctx.lineWidth = 1.5;
    for (const object of scene.deepSky) {
      if (object.magnitude! > deepLimit) break;
      const p = place(cameraFromSky, object.vector);
      if (!p || !onScreen(p.x, p.y, 5)) continue;
      const above = isUp(object.vector);
      ctx.strokeStyle = above ? "#d33" : "#4a0b0b";
      ctx.beginPath();
      if (object.type.startsWith("galaxy")) ctx.ellipse(p.x, p.y, 7, 3.5, -0.5, 0, 2 * Math.PI);
      else if (object.type.includes("cluster") || object.type === "star group") {
        ctx.setLineDash(object.type === "globular cluster" ? [] : [2, 3]);
        ctx.arc(p.x, p.y, 5.5, 0, 2 * Math.PI);
      } else ctx.rect(p.x - 4.5, p.y - 4.5, 9, 9);
      ctx.stroke();
      ctx.setLineDash([]);
      drawn.push({ object, ...p });
      if (above) labels.push(this.label(object.id, object.label, p.x, p.y, 11, 13, object.magnitude! - (object.id.startsWith("M") ? 1.5 : 0)));
    }

    // Sun, Moon and planets
    for (const object of scene.bodies) {
      const p = place(cameraFromSky, object.vector);
      if (!p || !onScreen(p.x, p.y, 15) || (object.magnitude! > limit && object.id !== "Uranus" && object.id !== "Neptune")) continue;
      if (object.magnitude! > Math.max(6, limit) && view.fov > 40 * DEG) continue;
      const above = isUp(object.vector);
      const radius = object.kind === "planet" ? Math.max(3, 5 - 0.6 * object.magnitude!) : 11;
      this.dot(p.x, p.y, Math.min(7, radius) + (object.kind === "planet" ? 0 : 4), above ? "#ff8a70" : "#4a0b0b");
      if (object.kind === "moon") {
        ctx.fillStyle = "#000";
        ctx.font = `600 10px ${FONT}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(`${Math.round(object.illuminated! * 100)}%`, p.x, p.y);
      }
      drawn.push({ object, ...p });
      if (above) labels.push(this.label(object.id, object.label, p.x, p.y, radius + 6, 15, -3));
    }

    // Found by searching, but too faint to be drawn otherwise
    const { selected } = scene;
    if (selected && selected.kind !== "constellation" && !drawn.some((d) => d.object.id === selected.id)) {
      const p = place(cameraFromSky, selected.vector);
      if (p && onScreen(p.x, p.y, 5)) {
        this.dot(p.x, p.y, 2, "#ff9a88");
        drawn.push({ object: selected, ...p });
      }
    }

    const cardinal = COMPASS.map((text, i): LabelRequest | null => {
      const p = place(cameraFromEarth, earthVector(i * 45 * DEG, 0));
      return p && onScreen(p.x, p.y) ? this.label(`compass ${text}`, text, p.x, p.y, 0, 18, -4, true) : null;
    });
    labels.push(...cardinal.filter((l) => l !== null));

    if (!scene.named) labels.length = 0;
    // Unnamed stars are everywhere and say nothing. They can still be tapped.
    const center = scene.named ? pick(drawn.filter((d) => d.object.label), width / 2, height / 2, CENTER_RADIUS) : null;
    const marked = scene.selected ? drawn.find((d) => d.object.id === scene.selected!.id) : center;
    if (marked?.object.label) {
      const own = labels.find((l) => l.key === marked.object.id);
      if (own) Object.assign(own, { priority: -9, gap: 19 });
      else labels.push(this.label(marked.object.id, marked.object.label, marked.x, marked.y, 19, 14, -9));
    }

    // Labels
    const most = Math.round(6 + (width * height) / 26000);
    const placed = placeLabels(labels, view, most, this.labelled);
    this.labelled = new Set(placed.map((l) => l.key));
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    for (const { key, text, left, middle, height: size } of placed) {
      const isMarked = key === marked?.object.id;
      ctx.font = `${isMarked || key.startsWith("compass") ? 600 : 400} ${size}px ${FONT}`;
      ctx.strokeStyle = "#000";
      ctx.lineWidth = 3;
      ctx.strokeText(text, left, middle);
      ctx.fillStyle = isMarked ? "#ff9a88" : key.startsWith("constellation") ? "#b02222" : "#f44";
      ctx.fillText(text, left, middle);
    }

    // The middle of the screen, and the object it names
    ctx.strokeStyle = "#a22";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(width / 2, height / 2, 26, 0, 2 * Math.PI);
    ctx.stroke();
    if (marked) {
      ctx.strokeStyle = "#ff9a88";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(marked.x, marked.y, 14, 0, 2 * Math.PI);
      ctx.stroke();
    }
    if (selected && scene.guiding && scene.named) this.arrow(view, apply(cameraFromSky, selected.vector));
    return { drawn, center };
  }

  private arrow({ width, height }: View, toward: Vec3): void {
    const { ctx } = this;
    const { angle, x, y } = guideTo(toward);
    const at = (along: number, across: number) => [width / 2 + along * x - across * y, height / 2 + along * y + across * x] as const;
    ctx.beginPath();
    ctx.moveTo(...at(74, 0));
    ctx.lineTo(...at(44, 17));
    ctx.lineTo(...at(51, 0));
    ctx.lineTo(...at(44, -17));
    ctx.closePath();
    ctx.fillStyle = "#ff9a88";
    ctx.fill();
    ctx.font = `600 18px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.strokeStyle = "#000";
    ctx.lineWidth = 4;
    const text = `${Math.round(angle / DEG)}°`;
    ctx.strokeText(text, ...at(98, 0));
    ctx.fillText(text, ...at(98, 0));
  }

  private dot(x: number, y: number, radius: number, color: string): void {
    this.ctx.fillStyle = color;
    this.ctx.beginPath();
    this.ctx.arc(x, y, radius, 0, 2 * Math.PI);
    this.ctx.fill();
  }

  private label(key: string, text: string, x: number, y: number, gap: number, size: number, priority: number, centered = false): LabelRequest {
    const cacheKey = `${size} ${text}`;
    let width = this.widths.get(cacheKey);
    if (width === undefined) {
      this.ctx.font = `600 ${size}px ${FONT}`;
      width = this.ctx.measureText(text).width;
      this.widths.set(cacheKey, width);
    }
    return { key, text, x, y, gap, width, height: size, priority, centered };
  }

  /** In this projection the horizon is a circle. */
  private ground({ view, cameraFromEarth: m }: Scene): void {
    const { ctx } = this;
    const { width, height } = view;
    const [x, y] = [m[2], m[5]];
    const z = Math.abs(m[8]) < 1e-3 ? (m[8] < 0 ? -1e-3 : 1e-3) : m[8];
    const k = 2 * viewScale(view);
    ctx.beginPath();
    ctx.arc(width / 2 + (k * x) / z, height / 2 + (k * y) / z, k / Math.abs(z), 0, 2 * Math.PI);
    ctx.strokeStyle = "#a22";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    if (z > 0) ctx.rect(0, 0, width, height); // Looking up: the ground is outside the circle.
    ctx.fillStyle = "#170202";
    ctx.fill("evenodd");
  }
}
