import { RunAnalyzer, type RunAnalysis, type RunOptions, type RunProgress, type StackImage, type StackResult } from "./run";

export type ToWorker =
  | { type: "start"; options: RunOptions }
  | { type: "frame"; rgba: Uint8ClampedArray; timeMs: number }
  | { type: "finish" };

export type FromWorker =
  | { type: "frame-done"; progress: RunProgress; workMs: number }
  | { type: "result"; result: StackResult; image: StackImage }
  | { type: "finished"; analysis: RunAnalysis }
  | { type: "failed"; message: string };

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
  postMessage(message: FromWorker, transfer?: Transferable[]): void;
};

let analyzer: RunAnalyzer | null = null;

scope.onmessage = ({ data }) => {
  try {
    if (data.type === "start") {
      analyzer = new RunAnalyzer(data.options, (result, image) => {
        scope.postMessage({ type: "result", result, image }, [image.gray.buffer]);
      });
    } else if (data.type === "frame" && analyzer) {
      const started = performance.now();
      const progress = analyzer.addFrame(data.rgba, data.timeMs);
      scope.postMessage({ type: "frame-done", progress, workMs: performance.now() - started });
    } else if (data.type === "finish" && analyzer) {
      const analysis = analyzer.finish();
      analyzer = null;
      scope.postMessage({ type: "finished", analysis });
    }
  } catch (error) {
    scope.postMessage({ type: "failed", message: error instanceof Error ? error.message : String(error) });
  }
};
