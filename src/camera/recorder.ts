import { onVideoFrame } from "./camera";
import type { RunAnalysis, RunProgress, StackImage, StackResult } from "./run";
import type { FromWorker, ToWorker } from "./worker";

export interface RunTimings {
  framesDelivered: number;
  framesUsed: number;
  /** Frames that arrived while earlier ones were still being worked on. */
  framesSkipped: number;
  meanGrabMs: number;
  meanWorkMs: number;
  longestWorkMs: number;
}

export interface Recording {
  analysis: RunAnalysis;
  images: StackImage[];
  timings: RunTimings;
  /** Why the run ended early, if it did. */
  stoppedBecause: string | null;
}

export interface RecorderEvents {
  onProgress(progress: RunProgress): void;
  onResult(result: StackResult): void;
}

/** Feeds live frames to the worker, one at a time, until the run is done. */
export class Recorder {
  private readonly worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  private readonly canvas = document.createElement("canvas");
  private readonly images: StackImage[] = [];
  private stopFrames = () => {};
  private busy = false;
  private finishing = false;
  private stoppedBecause: string | null = null;
  private grabMs = 0;
  private workMs = 0;
  private timings: RunTimings = {
    framesDelivered: 0, framesUsed: 0, framesSkipped: 0, meanGrabMs: 0, meanWorkMs: 0, longestWorkMs: 0,
  };
  private settle!: { resolve: (r: Recording) => void; reject: (e: Error) => void };

  constructor(private readonly video: HTMLVideoElement, private readonly targetBlocks: number, private readonly events: RecorderEvents) {}

  run(): Promise<Recording> {
    const { videoWidth: width, videoHeight: height } = this.video;
    this.canvas.width = width;
    this.canvas.height = height;
    const context = this.canvas.getContext("2d", { willReadFrequently: true, alpha: false });
    return new Promise((resolve, reject) => {
      this.settle = { resolve, reject };
      if (!context || width === 0) return this.fail("The browser couldn't read the video.");
      this.worker.onmessage = ({ data }: MessageEvent<FromWorker>) => this.receive(data);
      this.worker.onerror = (event) => this.fail(event.message || "The analysis stopped working. Try 1080p.");
      this.send({ type: "start", options: { width, height, targetBlocks: this.targetBlocks } });
      const deadline = performance.now() + this.targetBlocks * 2500 + 15000;
      this.stopFrames = onVideoFrame(this.video, () => {
        if (this.finishing) return;
        this.timings.framesDelivered++;
        if (this.video.videoWidth !== width || this.video.videoHeight !== height) {
          return this.stop("The picture changed shape, probably because the phone's screen rotated. Lock the rotation.");
        }
        if (performance.now() > deadline) return this.stop("Too many frames had to be dropped, so the run ran out of time.");
        if (this.busy) {
          this.timings.framesSkipped++;
          return;
        }
        try {
          const started = performance.now();
          context.drawImage(this.video, 0, 0, width, height);
          const rgba = context.getImageData(0, 0, width, height).data;
          this.grabMs += performance.now() - started;
          this.busy = true;
          this.timings.framesUsed++;
          this.send({ type: "frame", rgba, timeMs: started }, [rgba.buffer]);
        } catch (error) {
          this.fail(`The browser couldn't read a frame. ${error instanceof Error ? error.message : ""}`);
        }
      });
    });
  }

  /** Ends the run and analyzes what there is. */
  stop(reason: string | null): void {
    if (this.finishing) return;
    this.finishing = true;
    this.stoppedBecause = reason;
    this.stopFrames();
    this.send({ type: "finish" });
  }

  private send(message: ToWorker, transfer: Transferable[] = []): void {
    this.worker.postMessage(message, transfer);
  }

  private receive(message: FromWorker): void {
    if (message.type === "failed") this.fail(`${message.message}. If memory ran out, try 1080p.`);
    if (message.type === "result") {
      this.images.push(message.image);
      this.events.onResult(message.result);
    }
    if (message.type === "frame-done") {
      this.busy = false;
      this.workMs += message.workMs;
      this.timings.longestWorkMs = Math.max(this.timings.longestWorkMs, message.workMs);
      this.events.onProgress(message.progress);
      if (message.progress.done) this.stop(null);
    }
    if (message.type === "finished") {
      const used = Math.max(1, this.timings.framesUsed);
      this.timings.meanGrabMs = this.grabMs / used;
      this.timings.meanWorkMs = this.workMs / used;
      this.release();
      this.settle.resolve({
        analysis: message.analysis, images: this.images, timings: this.timings, stoppedBecause: this.stoppedBecause,
      });
    }
  }

  private fail(message: string): void {
    this.finishing = true;
    this.stopFrames();
    this.release();
    this.settle.reject(new Error(message));
  }

  private release(): void {
    this.worker.terminate();
    // Safari holds on to canvas memory until the canvas is emptied.
    this.canvas.width = 0;
    this.canvas.height = 0;
  }
}
