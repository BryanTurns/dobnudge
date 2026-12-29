/**
 * Targets, their current place in the sky, and which way to push the scope.
 * Angles are radians, positions are J2000, magnitudes and AU are as usual.
 * Nothing here touches the DOM or the network.
 */
export { search, type Searchable } from "./search";
export { catalog, catalogPosition, commonName, type CatalogEntry } from "./catalog";
export { deepSkyObjects, type DeepSkyObject, type DeepSkyType } from "./deep-sky";
export { calibrationStars, namedStars, starPosition, type NamedStar } from "./stars";
export { bodyPosition, SOLAR_SYSTEM, type BodyPosition, type SolarSystemBody } from "./solar-system";
export { constellationAt, type ConstellationName } from "./constellations";
export {
  COMET_ELEMENTS_STALE_DAYS,
  cometElementsAge,
  cometPosition,
  parseComets,
  type Comet,
  type CometPosition,
} from "./comets";
export { horizonFrame, sunAltitude, toAltAz, type AltAz, type HorizonOptions, type Place } from "./horizon";
export { carryAim, pushDirections, pushInDegrees, type Push, type PushInDegrees } from "./push";
export { skyBrightnessFromBortle, whatsUp, type Suggestion, type WhatsUp, type WhatsUpOptions } from "./whats-up";
export { DATA_CREDITS } from "./credits";
