// Builds src/solver/data/stars.json from Wikidata (CC0). See the README next to it.
// Usage: node scripts/build-star-catalog.mjs
import { writeFileSync } from "node:fs";

const FAINTEST = 6.5;
const EPOCH = 2027.0; // Positions are moved to this epoch. The axes stay J2000.
const HR_COUNT = 9110; // Harvard Revised numbers cover the naked-eye sky.
const BATCH = 300;
// Novae, supernovae, clusters and galaxies that were given HR numbers.
const NOT_STARS = new Set([92, 95, 182, 1057, 1841, 2472, 2496, 3515, 3671, 6309, 6515, 7189, 7539, 8296]);
const BANDS = { Q4892529: "V", Q66659648: "G", Q6746395: "B", Q15991308: "J", Q2520419: "K" };
const MILLIARCSEC = "http://www.wikidata.org/entity/Q22137107";
const RAD = Math.PI / 180;

const query = (from, to) => `
SELECT ?hr ?s ?ra ?dec ?mag ?band ?pmra ?pmraUnit ?pmdec ?pmdecUnit WHERE {
  VALUES ?hr { ${Array.from({ length: to - from + 1 }, (_, i) => `"HR ${from + i}"`).join(" ")} }
  ?s wdt:P528 ?hr ; wdt:P6257 ?ra ; wdt:P6258 ?dec ; p:P1215 ?m .
  ?m ps:P1215 ?mag ; wikibase:rank ?rank . FILTER(?rank != wikibase:DeprecatedRank)
  OPTIONAL { ?m pq:P1227 ?band }
  OPTIONAL { ?s p:P10752/psv:P10752 [ wikibase:quantityAmount ?pmra ; wikibase:quantityUnit ?pmraUnit ] }
  OPTIONAL { ?s p:P10751/psv:P10751 [ wikibase:quantityAmount ?pmdec ; wikibase:quantityUnit ?pmdecUnit ] }
}`;

async function fetchBatch(from) {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch("https://query.wikidata.org/sparql", {
      method: "POST",
      headers: { Accept: "application/sparql-results+json", "User-Agent": "star-catalog-builder/1.0" },
      body: new URLSearchParams({ query: query(from, Math.min(from + BATCH - 1, HR_COUNT)) }),
      signal: AbortSignal.timeout(60_000),
    });
    if (response.ok) return (await response.json()).results.bindings;
    if (attempt === 5) throw new Error(`HR ${from}: HTTP ${response.status}`);
    await new Promise((resolve) => setTimeout(resolve, 3000 * attempt));
  }
}

/** V, or a rough estimate from other bands for the ~1% of stars whose item has none. */
function visualMagnitude({ V, G, B, J, K, none }) {
  if (V !== undefined) return V;
  if (G !== undefined) return G + 0.13;
  if (B !== undefined && J !== undefined) return J + 0.63 * (B - J);
  if (J !== undefined && K !== undefined) return J + 2.6 * Math.max(-0.1, J - K);
  return none;
}

const starts = Array.from({ length: Math.ceil(HR_COUNT / BATCH) }, (_, i) => 1 + i * BATCH);
const rows = [];
await Promise.all(
  Array.from({ length: 3 }, async () => {
    for (let from; (from = starts.shift()) !== undefined; ) rows.push(...(await fetchBatch(from)));
  }),
);

const byItem = new Map();
for (const row of rows) {
  const id = row.s.value;
  const star = byItem.get(id) ?? { hr: Number(row.hr.value.slice(3)), ra: +row.ra.value, dec: +row.dec.value, mags: {} };
  byItem.set(id, star);
  const band = row.band ? BANDS[row.band.value.split("/").pop()] : "none";
  if (band) star.mags[band] = Math.min(star.mags[band] ?? Infinity, +row.mag.value);
  for (const key of ["pmra", "pmdec"]) {
    if (!row[key]) continue;
    const unit = row[`${key}Unit`].value;
    if (unit !== MILLIARCSEC) throw new Error(`${id}: unexpected proper motion unit ${unit}`);
    // A few double stars carry several values. The largest are bad, so keep the smallest.
    const value = +row[key].value;
    if (star[key] === undefined || Math.abs(value) < Math.abs(star[key])) star[key] = value;
  }
}

// Some stars have one item for the system and more for its components. Keep the brightest per HR number.
const byHr = new Map();
for (const star of byItem.values()) {
  star.mag = visualMagnitude(star.mags);
  if (star.mag === undefined || NOT_STARS.has(star.hr) || !(Math.abs(star.dec) <= 90) || !(star.ra >= 0 && star.ra < 360)) continue;
  if (star.mag < (byHr.get(star.hr)?.mag ?? Infinity)) byHr.set(star.hr, star);
}

const years = EPOCH - 2000;
const stars = [...byHr.values()]
  .filter((s) => s.mag <= FAINTEST)
  .map((s) => ({
    // Wikidata's RA proper motion already includes cos(dec).
    ra: (s.ra + ((s.pmra ?? 0) * years) / 3.6e6 / Math.cos(s.dec * RAD) + 360) % 360,
    dec: s.dec + ((s.pmdec ?? 0) * years) / 3.6e6,
    mag: s.mag,
    hr: s.hr,
  }))
  .sort((a, b) => a.mag - b.mag || a.hr - b.hr);

if (stars.length < 7500) throw new Error(`Only ${stars.length} stars. Is Wikidata incomplete?`);
const lines = stars.map((s) => `[${s.ra.toFixed(4)},${s.dec.toFixed(4)},${s.mag.toFixed(2)}]`);
writeFileSync(new URL("../src/solver/data/stars.json", import.meta.url), `[\n${lines.join(",\n")}\n]\n`);
console.log(`${stars.length} stars from ${byItem.size} Wikidata items`);
