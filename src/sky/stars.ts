import type { RaDec } from "../types";
import { STAR_DATA } from "./data/stars";
import type { Searchable } from "./search";

const DEG = Math.PI / 180;
const MAS = DEG / 3600000;
const J2000 = Date.UTC(2000, 0, 1, 12);
const MS_PER_YEAR = 365.25 * 86400000;
const CALIBRATION_MAGNITUDE = 3.5;

const GREEK: Record<string, string> = {
  α: "Alpha", β: "Beta", γ: "Gamma", δ: "Delta", ε: "Epsilon", ζ: "Zeta", η: "Eta", θ: "Theta",
  ι: "Iota", κ: "Kappa", λ: "Lambda", μ: "Mu", ν: "Nu", ξ: "Xi", ο: "Omicron", π: "Pi",
  ρ: "Rho", σ: "Sigma", τ: "Tau", υ: "Upsilon", φ: "Phi", χ: "Chi", ψ: "Psi", ω: "Omega",
};

/** Familiar names that are neither the IAU name nor the Bayer letter. */
const OTHER_NAMES: Record<string, string[]> = {
  Polaris: ["North Star", "Pole Star"],
  "Rigil Kentaurus": ["Alpha Centauri"],
  Toliman: ["Alpha Centauri B"],
};

export interface NamedStar extends Searchable {
  /** Bayer or Flamsteed designation, such as "α Boo" or "31 Ori". Empty if it has neither. */
  designation: string;
  /** IAU abbreviation, such as "Boo". */
  constellation: string;
  magnitude: number;
  /** J2000 axes, where the star was in 2000. `starPosition` gives where it is now. */
  position: RaDec;
  /** Motion in radians per year. `ra` is already multiplied by cos(dec). */
  motion: RaDec;
}

function parse(line: string): NamedStar {
  const [id = "", letter = "", constellation = "", magnitude, ra, dec, motionRa, motionDec] = line.split(";");
  const designation = letter && `${letter} ${constellation}`;
  const greek = GREEK[letter[0] ?? ""];
  // "γ1 Ari" is found as "Gamma1 Ari" and "Gamma Ari".
  const spelled = greek ? [...new Set([greek + letter.slice(1), greek])].map((name) => `${name} ${constellation}`) : [];
  return {
    id,
    names: [...(designation ? [designation] : []), ...spelled, ...(OTHER_NAMES[id] ?? [])],
    designation,
    constellation,
    magnitude: Number(magnitude),
    position: { ra: Number(ra) * DEG, dec: Number(dec) * DEG },
    motion: { ra: Number(motionRa) * MAS, dec: Number(motionDec) * MAS },
  };
}

let named: readonly NamedStar[] | undefined;
let calibration: readonly NamedStar[] | undefined;

/** Every star with an IAU name down to magnitude 6, brightest first. */
export function namedStars(): readonly NamedStar[] {
  named ??= STAR_DATA.split("\n").map(parse).sort((a, b) => a.magnitude - b.magnitude);
  return named;
}

/** The named stars that are easy to find by eye, to magnitude 3.5, brightest first. */
export function calibrationStars(): readonly NamedStar[] {
  calibration ??= namedStars().filter((star) => star.magnitude <= CALIBRATION_MAGNITUDE);
  return calibration;
}

/**
 * Where the star is now, in J2000 axes. By 2026 Arcturus has moved 1′ and Alpha
 * Centauri 1.6′ since 2000, which would otherwise go straight into the calibration.
 */
export function starPosition({ position, motion }: NamedStar, when: Date): RaDec {
  const years = (when.getTime() - J2000) / MS_PER_YEAR;
  return {
    ra: (position.ra + (motion.ra * years) / Math.cos(position.dec) + 2 * Math.PI) % (2 * Math.PI),
    dec: position.dec + motion.dec * years,
  };
}
