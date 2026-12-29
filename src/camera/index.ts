/** Star detection and frame stacking for the rest of the app. Nothing here touches the DOM. */
export { analyzeFrame, detectStars, type DetectOptions, type Detection, type DetectionReport } from "./detect";
export { addLuminance, LevelMeter, luminanceFrame, stretchFrame, type LevelStats, type Stretch } from "./luminance";
export {
  addAligned, assumedOptics, estimateMotion, motionMap, NO_MOTION, stackFrames,
  type Motion, type MotionEstimate, type Optics,
} from "./stack";
export { RunAnalyzer, type ConfirmedStar, type RunAnalysis, type RunOptions, type RunProgress, type StackResult } from "./run";
