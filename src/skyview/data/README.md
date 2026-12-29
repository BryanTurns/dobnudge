# Sky view data

| File | Source | License |
|---|---|---|
| `constellations.ts`, lines | [ConstellationLines](https://github.com/MarcvdSluys/ConstellationLines) by Marc van der Sluys ([DOI](https://doi.org/10.5281/zenodo.10397192)) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `constellations.ts`, star positions | [Wikidata](https://www.wikidata.org/) | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `wmm2025.ts` | [World Magnetic Model 2025](https://www.ncei.noaa.gov/products/world-magnetic-model), NOAA NCEI and British Geological Survey | U.S. Government material, not subject to copyright |

Changes to ConstellationLines: its star numbers were replaced by J2000
coordinates in degrees, rounded to 0.01°. The page must credit it, and does so
under Data in the sensor panel.

The magnetic model is valid from 2025 to 2030. After that, get the next one.

## Rebuild

Download `ConstellationLines.csv` from the first source and `WMM2025.COF` from
the third, then run this. It asks Wikidata for the star positions.

```sh
node src/skyview/data/build-data.mjs ConstellationLines.csv WMM2025.COF
```
