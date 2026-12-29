import { brightestRate, chooseLens, constraintsFor, slowerRates, tookEffect } from "./controls";

type Values = Record<string, unknown>;

export interface AppliedSetting {
  name: string;
  wanted: number | string;
  actual: unknown;
  worked: boolean;
  error?: string;
}

export interface Size {
  width: number;
  height: number;
}

export interface RateSample {
  rate: number;
  reported: number | null;
  level: number;
}

/** The live rear camera. Reports what the browser says rather than what was asked for. */
export class LiveCamera {
  readonly applied: AppliedSetting[] = [];
  rateSamples: RateSample[] = [];
  cameras: MediaDeviceInfo[] = [];
  private stream: MediaStream | null = null;
  /** applyConstraints replaces earlier constraints, so all of them are sent each time. */
  private wanted: Values = {};

  constructor(private readonly video: HTMLVideoElement) {}

  get track(): MediaStreamTrack | null {
    return this.stream?.getVideoTracks()[0] ?? null;
  }

  get settings(): Values {
    return { ...this.track?.getSettings() };
  }

  get capabilities(): Values | null {
    return this.track?.getCapabilities ? { ...this.track.getCapabilities() } : null;
  }

  async open(size: Size, deviceId?: string): Promise<void> {
    this.close();
    this.applied.length = 0;
    this.rateSamples = [];
    this.wanted = { width: { ideal: size.width }, height: { ideal: size.height } };
    await this.request(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: "environment" } });
    // Labels are only readable once permission has been given.
    this.cameras = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
    if (deviceId) return;
    const best = chooseLens(this.cameras);
    if (best && best.label !== this.track?.label) {
      this.close();
      try {
        await this.request({ deviceId: { exact: best.deviceId } });
      } catch {
        await this.request({ facingMode: { ideal: "environment" } });
      }
    }
  }

  close(): void {
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = null;
    this.video.srcObject = null;
  }

  private async request(which: Values): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...which, ...this.wanted } });
    this.video.srcObject = this.stream;
    await this.video.play();
  }

  /** Applies one setting, then reads it back. */
  async set(name: string, value: number | string, step?: number): Promise<AppliedSetting> {
    const track = this.track;
    const before = this.wanted;
    this.wanted = { ...before, ...constraintsFor(name, value, this.capabilities) };
    const result: AppliedSetting = { name, wanted: value, actual: null, worked: false };
    try {
      await track?.applyConstraints(this.wanted as MediaTrackConstraints);
      await wait(400);
    } catch (error) {
      this.wanted = before;
      result.error = error instanceof Error ? error.message || error.name : String(error);
    }
    result.actual = this.settings[name] ?? null;
    result.worked = !result.error && tookEffect(value, result.actual, step);
    this.applied.push(result);
    return result;
  }

  /** Tries slower frame rates, in case they allow longer exposures, and keeps the brightest. */
  async findBrightestRate(onStep: (rate: number) => void, stopped: () => boolean): Promise<void> {
    const start = this.settings["frameRate"];
    const current = typeof start === "number" && start > 0 ? start : 30;
    const rates = slowerRates(this.capabilities, current);
    this.rateSamples = [];
    if (rates.length === 0) return;
    const sample = async (rate: number) => {
      const reported = this.settings["frameRate"];
      const level = await this.averageLevel();
      this.rateSamples.push({ rate, reported: typeof reported === "number" ? reported : null, level });
    };
    onStep(current);
    await sample(current);
    for (const rate of rates) {
      if (stopped()) return;
      onStep(rate);
      await this.set("frameRate", rate);
      // Auto exposure needs a few frames to settle.
      await wait(1500 + 2500 / rate);
      await sample(rate);
    }
    if (stopped()) return;
    const best = brightestRate(this.rateSamples) ?? current;
    onStep(best);
    await this.set("frameRate", best);
    await wait(1500);
  }

  /** Mean linear brightness of the picture, 0 to 1. */
  private async averageLevel(): Promise<number> {
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 120;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    let sum = 0;
    for (let k = 0; k < 4; k++) {
      context.drawImage(this.video, 0, 0, canvas.width, canvas.height);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < data.length; i += 4) sum += ((data[i]! + data[i + 1]! + data[i + 2]!) / 765) ** 2.2;
      await wait(150);
    }
    return sum / (4 * canvas.width * canvas.height);
  }
}

export function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Calls back once per new video frame until the returned function is called. */
export function onVideoFrame(video: HTMLVideoElement, callback: () => void): () => void {
  let active = true;
  if ("requestVideoFrameCallback" in video) {
    const next = () => {
      if (!active) return;
      video.requestVideoFrameCallback(next);
      callback();
    };
    video.requestVideoFrameCallback(next);
  } else {
    let last = -1;
    const next = () => {
      if (!active) return;
      requestAnimationFrame(next);
      const now = (video as HTMLVideoElement).currentTime;
      if (now === last) return;
      last = now;
      callback();
    };
    requestAnimationFrame(next);
  }
  return () => {
    active = false;
  };
}
