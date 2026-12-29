import type { RaDec } from "../types";
import { DEEP_SKY_DATA } from "./data/deep-sky";
import type { Searchable } from "./search";

const DEG = Math.PI / 180;

const TYPES = {
  G: "galaxy",
  GPair: "galaxy group",
  GTrpl: "galaxy group",
  GGroup: "galaxy group",
  OCl: "open cluster",
  "*Ass": "star group",
  GCl: "globular cluster",
  PN: "planetary nebula",
  HII: "nebula",
  Neb: "nebula",
  EmN: "nebula",
  RfN: "nebula",
  "Cl+N": "cluster with nebula",
  SNR: "supernova remnant",
  DrkN: "dark nebula",
  "*": "star",
  "**": "double star",
  Nova: "star",
  Other: "unknown",
} as const;

export type DeepSkyType = (typeof TYPES)[keyof typeof TYPES];

export interface DeepSkyObject extends Searchable {
  type: DeepSkyType;
  position: RaDec;
  /** IAU abbreviation, such as "And". */
  constellation: string;
  magnitude: number | null;
  /** "B" magnitudes are blue: about 0.8 fainter than the eye sees for galaxies. */
  magnitudeBand: "V" | "B";
  /** Full angular diameters. */
  size: { major: number; minor: number } | null;
}

function parse(line: string): DeepSkyObject {
  const [id = "", ra, dec, type, constellation = "", magnitude, band, major, minor, ids, names] = line.split(";");
  return {
    id,
    names: [...(names ? names.split(",") : []), ...(ids ? ids.split(",") : [])],
    type: TYPES[type as keyof typeof TYPES],
    position: { ra: Number(ra) * DEG, dec: Number(dec) * DEG },
    constellation,
    magnitude: magnitude ? Number(magnitude) : null,
    magnitudeBand: band ? "B" : "V",
    size: major ? { major: (Number(major) / 60) * DEG, minor: (Number(minor || major) / 60) * DEG } : null,
  };
}

const CATALOG_ORDER = ["M", "NGC", "IC"];

function order({ id }: DeepSkyObject): number {
  const [, prefix = "", number = "0"] = /^([A-Za-z]+) ?(\d+)/.exec(id) ?? [];
  const catalog = CATALOG_ORDER.indexOf(prefix);
  return (catalog < 0 ? CATALOG_ORDER.length : catalog) * 1e6 + Number(number);
}

let objects: readonly DeepSkyObject[] | undefined;

/** Messier, then NGC, IC and a few well-known others. Parsed on first use. */
export function deepSkyObjects(): readonly DeepSkyObject[] {
  objects ??= DEEP_SKY_DATA.split("\n").map(parse).sort((a, b) => order(a) - order(b));
  return objects;
}
