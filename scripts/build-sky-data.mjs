// Regenerates src/sky/data/*.ts from their sources: node scripts/build-sky-data.mjs
// Sources and licenses are recorded in src/sky/data/README.md.
import { writeFile } from "node:fs/promises";
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { Constellation } from "astronomy-engine";

// Node gives up on a slow server after 250 ms by default.
setDefaultAutoSelectFamilyAttemptTimeout(10_000);

const OPENNGC_COMMIT = "d839b002484f4de9b3c3ead060df2bf12bc1e072";
const OPENNGC = `https://raw.githubusercontent.com/mattiaverga/OpenNGC/${OPENNGC_COMMIT}/database_files/`;
const STAR_NAMES = "https://exopla.net/star-names/modern-iau-star-names/";
const WIKIDATA = "https://query.wikidata.org/sparql";
const STAR_MAG_LIMIT = 6;
const OUT = new URL("../src/sky/data/", import.meta.url);

/** Names in common use that OpenNGC lacks. Keyed by its Name column. */
const EXTRA_NAMES = {
  NGC0104: ["47 Tucanae"],
  NGC0224: ["Great Andromeda Nebula"],
  NGC0457: ["Owl Cluster", "ET Cluster"],
  NGC0869: ["Double Cluster"],
  NGC0884: ["Double Cluster"],
  NGC1535: ["Cleopatra's Eye"],
  NGC2237: ["Rosette Nebula"],
  NGC2239: ["Rosette Cluster"],
  NGC2392: ["Eskimo Nebula", "Clown Face Nebula"],
  NGC2632: ["Beehive Cluster", "Praesepe"],
  NGC3242: ["Ghost of Jupiter"],
  NGC5866: ["Spindle Galaxy"],
  NGC6205: ["Hercules Globular Cluster"],
  NGC6405: ["Butterfly Cluster"],
  NGC6475: ["Ptolemy's Cluster"],
  NGC6705: ["Wild Duck Cluster"],
  NGC7009: ["Saturn Nebula"],
  NGC7662: ["Blue Snowball"],
  NGC7789: ["Caroline's Rose"],
  Mel022: ["Seven Sisters"],
};

async function get(url, init) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`${response.status} from ${url}`);
  return response.text();
}

function parseCsv(text) {
  const [head, ...lines] = text.trim().split(/\r?\n/).map((line) => line.split(";"));
  return lines.map((cells) => Object.fromEntries(head.map((key, i) => [key, cells[i] ?? ""])));
}

/** "NGC0224" to "NGC 224", "M040" to "M40". */
function displayId(name) {
  const [, prefix, number, rest] = /^([A-Za-z]+)0*(\d+)(.*)$/.exec(name);
  const component = rest.trim();
  return `${prefix}${prefix === "M" ? "" : " "}${number}${component.startsWith("NED") ? " " : ""}${component}`;
}

function sexagesimal(text) {
  const [a, b, c] = text.split(":");
  const value = Math.abs(Number(a)) + Number(b) / 60 + Number(c) / 3600;
  return a.startsWith("-") ? -value : value;
}

const trim = (value, digits) => (value === "" ? "" : String(Number(Number(value).toFixed(digits))));
const unique = (values) => [...new Set(values)];

async function deepSky() {
  const rows = (await Promise.all(["NGC.csv", "addendum.csv"].map((f) => get(OPENNGC + f)))).flatMap(parseCsv);
  const byName = new Map(rows.map((row) => [row.Name, row]));
  const references = (row) => [
    ...(row.M ? [`M${row.M}`] : []),
    ...row.NGC.split(",").filter(Boolean).map((n) => `NGC${n.trim()}`),
    ...row.IC.split(",").filter(Boolean).map((n) => `IC${n.trim()}`),
  ];

  // Follow each duplicate to a real entry. Some point at other duplicates.
  const aliases = new Map();
  const dropped = { nonexistent: 0, components: 0, unresolved: [] };
  for (const row of rows.filter((r) => r.Type === "Dup")) {
    const seen = new Set([row.Name]);
    const queue = [row];
    let real;
    while (queue.length && !real) {
      for (const name of references(queue.shift())) {
        const next = name.startsWith("M") ? rows.find((r) => r.M === name.slice(1)) : byName.get(name);
        if (!next || seen.has(next.Name)) continue;
        seen.add(next.Name);
        if (next.Type === "Dup") queue.push(next);
        else { real = next; break; }
      }
    }
    if (real) aliases.set(real.Name, [...(aliases.get(real.Name) ?? []), row.Name]);
    else dropped.unresolved.push(row.Name);
  }

  const lines = [];
  for (const row of rows) {
    if (row.Type === "Dup") continue;
    if (row.Type === "NonEx" || !row.RA) { dropped.nonexistent++; continue; }
    // "IC0080 NED01" is one member of the pair listed as IC0080.
    if (row.Name.includes(" NED") && byName.has(row.Name.split(" ")[0])) { dropped.components++; continue; }
    const messier = row.M ? `M${Number(row.M)}` : "";
    const id = messier || displayId(row.Name);
    const caldwell = /(?:^|,)\s*C 0*(\d+)/.exec(row.Identifiers)?.[1];
    const ids = unique([row.Name, ...references(row).filter((r) => !r.startsWith("M")), ...(aliases.get(row.Name) ?? [])]
      .map(displayId).concat(caldwell ? [`C ${caldwell}`] : [])).filter((alias) => alias !== id);
    if (row.Name === "NGC5866") ids.push("M102");
    const names = unique([...row["Common names"].split(",").map((n) => n.trim()).filter(Boolean)
      .map((n) => n.replace(/^omega/, "Omega")), ...(EXTRA_NAMES[row.Name] ?? [])]);
    const constellation = /^Se[12]$/.test(row.Const) ? "Ser" : row.Const;
    lines.push([
      id, trim(sexagesimal(row.RA) * 15, 3), trim(sexagesimal(row.Dec), 3), row.Type, constellation,
      trim(row["V-Mag"] || row["B-Mag"], 1), row["V-Mag"] || !row["B-Mag"] ? "" : "B",
      trim(row.MajAx, 1), row.MinAx === row.MajAx ? "" : trim(row.MinAx, 1), ids.join(","), names.join(","),
    ].join(";").replace(/;+$/, ""));
  }
  console.log(`deep sky: ${lines.length} objects`, dropped);
  return lines;
}

const median = (values) => [...values].sort((a, b) => a - b)[values.length >> 1];
const text = (html) => html.replace(/<[^>]+>/g, "").replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(code))
  .replace(/&amp;/g, "&").trim();

async function stars() {
  const page = await get(STAR_NAMES);
  const rows = [...page.slice(page.indexOf("<tbody>")).matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)]
    .map(([, row]) => [...row.matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map(([, cell]) => text(cell)))
    .filter((cells) => /^-?\d+(\.\d+)?$/.test(cells[15]) && Number(cells[15]) <= STAR_MAG_LIMIT);
  if (rows.length < 500) throw new Error(`only ${rows.length} stars: has the page changed?`);

  const query = `SELECT DISTINCT ?hip ?key ?value WHERE {
    VALUES ?hip { ${unique(rows.map((r) => r[3]).filter(Boolean)).map((hip) => `"HIP ${hip}"`).join(" ")} }
    ?star p:P528 [ ps:P528 ?hip ].
    VALUES (?key ?p ?ps) { ("ra" p:P6257 ps:P6257) ("dec" p:P6258 ps:P6258)
      ("motionRa" p:P10752 ps:P10752) ("motionDec" p:P10751 ps:P10751) }
    ?star ?p [ ?ps ?value ]. }`;
  const { results } = JSON.parse(await get(WIKIDATA, {
    method: "POST",
    headers: { "User-Agent": "catalog-build/1.0", Accept: "application/sparql-results+json" },
    body: new URLSearchParams({ query }),
  }));
  const known = {};
  for (const { hip, key, value } of results.bindings) {
    ((known[hip.value.slice(4)] ??= {})[key.value] ??= []).push(Number(value.value));
  }

  const replaced = [];
  const lines = rows.map((cells) => {
    const [name, , , hip, bayer] = cells;
    let position = { ra: Number(cells[13]), dec: Number(cells[14]) };
    const wiki = known[hip];
    if (hip && !(wiki?.ra && wiki.dec && wiki.motionRa && wiki.motionDec)) throw new Error(`${name} is not in Wikidata`);
    if (wiki) {
      // The IAU table has some wrong positions, by up to 100 degrees. Where Wikidata disagrees, it is right.
      const agrees = wiki.ra.some((ra) => wiki.dec.some((dec) => separationDegrees({ ra, dec }, position) < 1 / 60));
      if (!agrees) {
        replaced.push(name);
        position = { ra: median(wiki.ra), dec: median(wiki.dec) };
      }
    }
    const constellation = Constellation(position.ra / 15, position.dec).symbol;
    // "ψ 1 Orionis" to "ψ1", "δ Bootis A" to "δ", "31 Ori" to "31".
    const [, letter = "", index = ""] = /^([α-ω]|\d+|[A-Za-z]{1,2}(?= )) ?(\d*)/u.exec(bayer.normalize("NFKC")) ?? [];
    return [name, letter + index, constellation, Number(cells[15]), trim(position.ra, 4), trim(position.dec, 4),
      // Several published measurements per star. The median ignores outliers.
      Math.round(wiki ? median(wiki.motionRa) : 0), Math.round(wiki ? median(wiki.motionDec) : 0)].join(";");
  });
  console.log(`stars: ${lines.length}, positions replaced: ${replaced.join(", ")}`);
  return lines;
}

function separationDegrees(a, b) {
  const [ra1, dec1, ra2, dec2] = [a.ra, a.dec, b.ra, b.dec].map((x) => (x * Math.PI) / 180);
  const h = Math.sin((dec1 - dec2) / 2) ** 2 + Math.cos(dec1) * Math.cos(dec2) * Math.sin((ra1 - ra2) / 2) ** 2;
  return (2 * Math.asin(Math.sqrt(h)) * 180) / Math.PI;
}

const file = (name, notice, constant, lines) => {
  const data = lines.join("\n");
  if (/[`\\$]/.test(data)) throw new Error(`${name} needs escaping`);
  return writeFile(new URL(name, OUT), `/*! ${notice} */
// Generated by scripts/build-sky-data.mjs. Do not edit. Columns are described in README.md.
export const ${constant} = \`${data}\`;\n`);
};

const [objects, named] = await Promise.all([deepSky(), stars()]);
await file("deep-sky.ts", "Deep-sky data adapted from OpenNGC by Mattia Verga, licensed CC BY-SA 4.0 "
  + "(https://creativecommons.org/licenses/by-sa/4.0/). Source: https://github.com/mattiaverga/OpenNGC", "DEEP_SKY_DATA", objects);
await file("stars.ts", "Star names, positions and magnitudes adapted from the IAU Catalog of Star Names by the IAU Working Group "
  + "on Star Names, licensed CC BY (https://exopla.net/star-names/modern-iau-star-names/). Proper motions and corrected "
  + "positions from Wikidata (CC0).", "STAR_DATA", named);
