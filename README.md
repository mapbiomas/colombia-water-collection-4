![MapBiomas Agua](./mapbiomas-agua.png)

[![Back to Colombia All Initiatives](https://img.shields.io/badge/←%20Colombia%20All%20Initiatives-gray?style=for-the-badge)](https://github.com/mapbiomas/colombia-all-initiatives)

# MapBiomas Colombia

_**Water Mapping Module — Collection 4**_

MapBiomas Colombia's Water Collection 4 uses Landsat imagery and Google Earth Engine to map monthly surface water dynamics. The scripts process one-degree grid cells and group monthly classifications into 30 m images by year. A complete annual image contains bands `w_01` through `w_12`, from January to December.

## Repository Structure

```text
colombia-water-collection-4/
    ├── 01-training.samples-4.js
    ├── 02-classifier-4.js
    ├── 03-variable-remaps.js
    ├── 04-monthly-gapfill.js
    ├── 04-year-gapfill.js
    ├── 05-monthly-temporal-filter.js
    ├── 05-general-temporal-filter.js
    ├── 06-monthly-frequency-filter.js
    └── 06-general-frequency-filter.js
```

<img src="./water.webp" alt="Map of surface water dynamics in northern Colombia" width="100%">

## Methodological Steps

The output names below are relative to the Collection 4 Earth Engine asset folder at `projects/mapbiomas-colombia/assets/WATER/COLLECTION-4`.

| Script | Description |
| --- | --- |
| [01. Training samples](./01-training.samples-4.js) | Uses historical monthly water maps to identify stable water and non-water pixels, samples Landsat mosaics by class, and exports the sample table to `TRAINING/SAMPLES`. |
| [02. Monthly classification](./02-classifier-4.js) | Trains a Random Forest per month with the exported samples, flags water predictions within the historical urban footprint, and exports the results to `classification`. |
| [03. Variable-based remaps](./03-variable-remaps.js) | Applies spectral, terrain, and shade-mask rules where monthly mosaics are available and exports the results to `classification-clean`. |
| [04. Monthly gap fill](./04-monthly-gapfill.js) | Fills gaps for each calendar month independently using observations from earlier and later years and exports the results to `gapfill`. |
| [04. Within-year gap fill](./04-year-gapfill.js) | Fills remaining gaps between months of one year and writes a new version of that year's image to `gapfill`. |
| [05. Monthly temporal filter](./05-monthly-temporal-filter.js) | Uses neighboring months in the full series for interior corrections and agreement between the two inner years of each calendar-month group to fill endpoint gaps. Exports to `temporal-filter`. |
| [05. General temporal filter](./05-general-temporal-filter.js) | Smooths the continuous month-by-month series across year boundaries and fills remaining class-0 pixels with the temporal mode where available. Exports to `temporal-filter`. |
| [06. Monthly frequency filter](./06-monthly-frequency-filter.js) | Finds the most frequent class for each calendar month across included years. Exports one twelve-band stable-class image per grid cell and threshold to `frequency-filter`. |
| [06. General frequency filter](./06-general-frequency-filter.js) | Uses all valid monthly observations to replace rare water and non-water states and exports a corrected image for each year to `frequency`. |

## Getting Started

1. Open the script in the [Google Earth Engine Code Editor](https://code.earthengine.google.com/). Check that your account can read the configured assets and, where required, the shared module `users/ejvalero/water:00-api.js`.
2. Set the grid cell, years, and input and output versions. For classification, use the same grid cell, year, and sample version as the training export. For each later step, match the input folder and version to the output you intend to process.
3. Create or select a writable destination asset folder, check the preview layers, and launch the exports from **Tasks**. Most image exports use `<grid>-<year>-<version>`. The monthly frequency filter uses `<grid>-<threshold>`.

> [!IMPORTANT]
> Monthly gap fill reads `classification` by default. Point its input to `classification-clean` to use the variable-remap outputs. Both frequency scripts read `gapfill` by default. Review `overwrite_asset` in the variable-remap script before rerunning an export to an existing asset.
