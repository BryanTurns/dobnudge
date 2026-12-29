# Star catalog

`stars.json` is built by `node scripts/build-star-catalog.mjs`, last on
2026-12-29. It holds 8338 stars down to magnitude 6.5, brightest first. Columns:
RA and Dec in degrees, visual magnitude.

- **Source:** [Wikidata](https://www.wikidata.org/), every item with a Harvard
  Revised (HR) number.
- **License:** [CC0](https://creativecommons.org/publicdomain/zero/1.0/), as
  stated on [Wikidata:Licensing](https://www.wikidata.org/wiki/Wikidata:Licensing).
- **Required credit:** none.

**Epoch:** the axes are J2000, but the stars are where proper motion puts them
in 2027.0, not in 2000. A fixed date is enough: only a few nearby stars move
more than 0.1′ in 5 years. Rebuild with a new `EPOCH` in a decade or so.

Changes:

- Moved the stars to 2027.0. Where Wikidata lists several proper motions, the
  smallest is used, because a few of the large ones are wrong.
- Rounded positions to 0.0001° (0.4″) and magnitudes to 0.01.
- Estimated the V magnitude from other bands where it is missing (about 2%).
- Left out the 14 HR numbers that are novae, clusters or galaxies.
- Kept the brightest item where several share an HR number.

Close pairs are listed separately here. The solver merges them when it loads.

Compared with the Yale Bright Star Catalogue, positions agree to 0.01′ (median)
and 6 of its 2068 entries down to magnitude 5.2 are missing. The brightest is
Mira, a variable that is usually too faint to matter. That catalog is not bundled, because
HEASARC says it may still be under copyright. Hipparcos and Gaia were not used
either: ESA licenses them for non-commercial use only.
