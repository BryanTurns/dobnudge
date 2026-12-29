export interface Searchable {
  /** Shown first, such as "M13". */
  id: string;
  /** Other designations and common names. */
  names: readonly string[];
}

const PREFIXES: Record<string, string> = { messier: "m", caldwell: "c", barnard: "b", melotte: "mel", collinder: "cl" };

/** Lower case, no accents or punctuation, "Messier 013" as "m13", other words separated by spaces. */
function normalize(text: string): string {
  return text
    .normalize("NFD")
    .toLowerCase()
    .replace(/['’\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/^(messier|caldwell|barnard|melotte|collinder)(?= ?\d)/, (word) => PREFIXES[word]!)
    .replace(/^([a-z]+) ?0*(\d+)/, "$1$2");
}

interface Entry<T> {
  item: T;
  id: string;
  names: string[];
}

const indexes = new WeakMap<readonly Searchable[], Entry<Searchable>[]>();

function indexOf<T extends Searchable>(items: readonly T[]): Entry<T>[] {
  let index = indexes.get(items) as Entry<T>[] | undefined;
  if (!index) {
    index = items.map((item) => ({ item, id: normalize(item.id), names: item.names.map(normalize) }));
    indexes.set(items, index);
  }
  return index;
}

/** Lower is better; Infinity is no match. */
function score({ id, names }: Entry<unknown>, query: string): number {
  if (id === query) return 0;
  if (names.includes(query)) return 1;
  if (id.startsWith(query)) return 2;
  if (names.some((name) => name.startsWith(query))) return 3;
  if ([id, ...names].some((name) => name.includes(` ${query}`))) return 4;
  return Infinity;
}

/**
 * Finds deep-sky objects, stars or comets by designation or name, best first.
 * Ignores case, spacing, accents, punctuation and leading zeros. Ties keep the
 * order of `items`.
 */
export function search<T extends Searchable>(items: readonly T[], query: string, limit = 20): T[] {
  const wanted = normalize(query);
  if (!wanted) return [];
  return indexOf(items)
    .map((entry) => ({ item: entry.item, score: score(entry, wanted) }))
    .filter((match) => match.score < Infinity)
    .sort((a, b) => a.score - b.score)
    .slice(0, limit)
    .map((match) => match.item);
}
