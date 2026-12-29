# Sky data

Built by `node scripts/build-sky-data.mjs`, last on 2026-12-29. These files have
their own licenses. The MIT license of the code does not cover them.

The app must show the credits in `DATA_CREDITS` (`src/sky/credits.ts`).

## deep-sky.ts: CC BY-SA 4.0

Adapted from [OpenNGC](https://github.com/mattiaverga/OpenNGC) by Mattia Verga,
commit `d839b002484f4de9b3c3ead060df2bf12bc1e072` (2026-12-13), under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). This file is
under the same license, and so must be any changed version of it.

OpenNGC draws on NED, HyperLEDA, SIMBAD, HEASARC and Harold Corwin's NGC/IC
positions. Its README lists their acknowledgements.

Changes:

- Kept designation, position, type, constellation, magnitude, size and names.
  Rounded positions to 0.001° (3.6″), sizes to 0.1′ and magnitudes to 0.1.
- Used the B magnitude where V is missing, and marked it.
- Turned 651 duplicate entries into extra names of the object they repeat.
- Left out 10 nonexistent objects, and 362 members of pairs and groups that are
  listed as a whole.
- Listed M102 as a name of both M101 (as OpenNGC does) and NGC 5866 (as most
  Messier lists do).
- Added some common names, listed at the top of the script.

Columns, separated by `;`, with empty ones dropped from the end: designation,
RA and Dec (J2000 degrees), OpenNGC type, constellation, magnitude, `B` if the
magnitude is blue, major and minor diameter (arcminutes, minor left out if equal
or unknown), other designations, common names.

## stars.ts: CC BY

Adapted from the
[IAU Catalog of Star Names](https://exopla.net/star-names/modern-iau-star-names/)
by the IAU Working Group on Star Names, retrieved 2026-12-29. The page says the
names themselves are in the public domain and its other content is normally
CC BY, without giving a version.

Proper motions, and the positions noted below, are from
[Wikidata](https://www.wikidata.org/), which is
[CC0](https://creativecommons.org/publicdomain/zero/1.0/).

Changes:

- Kept the 531 stars of magnitude 6 or brighter that have a magnitude listed.
- Replaced the positions of 14 stars that were wrong by 16′ to 104°, among them
  Mizar, Alrescha and Errai. The script prints the list.
- Worked out constellations from positions, and tidied the designations.
- Added proper motions: the median of the values Wikidata lists. Heka and
  Mesarthim have no Hipparcos number in the table, so theirs are set to 0.

Columns: name, Bayer or Flamsteed designation, constellation, magnitude, RA and
Dec (J2000 degrees, epoch 2000), proper motion in RA (times cos Dec) and Dec
(milliarcseconds a year).

The Yale Bright Star Catalogue was not used, because HEASARC says it may still
be under copyright.

## Not bundled: comet elements

The app passes in the text of
[CometEls.txt](https://www.minorplanetcenter.net/iau/MPCORB/CometEls.txt) from
the IAU Minor Planet Center, whose
[FAQ](https://docs.minorplanetcenter.net/mpc-ops-docs/faqs/) says its data "is
made freely available to the public". `src/sky/fixtures/` holds six of its lines
for tests, with reference positions from
[JPL Horizons](https://ssd.jpl.nasa.gov/horizons/).
