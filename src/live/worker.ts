import { prepareSolver } from "../solver";
import { FixFinder, type Attempt, type FixFinderOptions } from "./fix-finder";

export type ToWorker =
  | { type: "start"; options: FixFinderOptions }
  | { type: "frame"; rgba: Uint8ClampedArray; time: number }
  | { type: "reset" };

export type FromWorker = { type: "ready"; attempt: Attempt | null } | { type: "failed"; message: string };

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
  postMessage(message: FromWorker): void;
};

let finder: FixFinder | null = null;

scope.onmessage = ({ data }) => {
  try {
    if (data.type === "start") {
      prepareSolver();
      finder = new FixFinder(data.options);
      scope.postMessage({ type: "ready", attempt: null });
    } else if (data.type === "reset") {
      finder?.reset();
    } else {
      scope.postMessage({ type: "ready", attempt: finder?.addFrame(data.rgba, data.time) ?? null });
    }
  } catch (error) {
    scope.postMessage({ type: "failed", message: error instanceof Error ? error.message : String(error) });
  }
};
