/**
 * @fileoverview Filter rare water and non-water observations across the
 * full monthly series for MapBiomas Colombia Water Collection 4. Export
 * one corrected image per grid cell and year to the frequency collection.
 *
 * Frequency classes:
 *
 * 1      = water
 * 2-N    = non-water
 * 0      = no-data
 * masked = no-data
 *
 * Global water frequency:
 *
 *     water observations / valid observations * 100
 *
 * Non-water frequency is the complement of water frequency, so it is
 * never computed as a separate band.
 *
 * No-data observations are excluded from the denominator.
 */

/**
 * Run settings for the grid cell, input collection, versions, year range,
 * rare-state threshold, and previews.
 */
var region_id = "ID2";

var input_version = "11";

var output_version = "1";

var country = "Colombia";

var input_collection = "gapfill";

var start_year = 1985;

var end_year = 2025;

var rare_percent = 0.02;

var preview = [2024];

var months_ids = [
  "01",
  "02",
  "03",
  "04",
  "05",
  "06",
  "07",
  "08",
  "09",
  "10",
  "11",
  "12",
];

/**
 * Validate configuration
 *
 * rare_percent is a fraction, not a percentage. Passing 5 instead of 0.05
 * would silently build a 500% threshold and rewrite the whole series, so
 * the value is checked before anything else runs.
 */
if (
  typeof rare_percent !== "number" ||
  isNaN(rare_percent) ||
  rare_percent < 0 ||
  rare_percent > 0.5
) {
  throw new Error(
    "rare_percent must be a fraction between 0 and 0.5. Received: " +
      rare_percent,
  );
}

var rare_threshold_percent = rare_percent * 100;

var threshold_label = " <= " + rare_threshold_percent + "%";

if (rare_percent >= 0.5) {
  print(
    "WARNING: at a 50% threshold both rules fire on every pixel. " +
      "The filter stops removing rare states and collapses each pixel " +
      "to its dominant class over the whole series.",
  );
}

/**
 * Assets
 */
var input_path =
  "projects/mapbiomas-colombia/assets/WATER/COLLECTION-4/" + input_collection;

var output_path =
  "projects/mapbiomas-colombia/assets/WATER/COLLECTION-4/frequency";

/**
 * Visualization
 */
var palette = [
  "000000", // ID 0: no-data
  "1965d6", // ID 1: water
  "e8e8e8", // ID 2: non-water
  "ff0000", // ID 3: urban areas
  "ff4c95", // ID 4: MNDWI
  "83ff56", // ID 5: CSF
  "800080", // ID 6: AWEI
  "00ffff", // ID 7: NDVI
  "ff7f50", // ID 8: GV
  "ffc0cb", // ID 9: HAND
  "006400", // ID 10: shade mask
];

var classification_vis = {
  min: 0,
  max: palette.length - 1,
  palette: palette,
};

var frequency_palette = [
  "b30000",
  "ff4d4d",
  "ff8c1a",
  "ffd24d",
  "66cc66",
  "1f78b4",
  "08306b",
];

var frequency_vis = {
  min: 0,
  max: 100,
  palette: frequency_palette,
};

/**
 * Filtered frequency ramp
 *
 * The filtered layer starts at the threshold, so stretching the ramp from
 * that value instead of from zero recovers the contrast that would
 * otherwise be spent on a range no pixel occupies.
 */
var filtered_frequency_vis = {
  min: rare_threshold_percent,
  max: 100,
  palette: frequency_palette,
};

/**
 * Threshold-sensitive diagnostics
 *
 * Rare-state masks are binary, so a single colour is enough. The greens
 * already in use are 83ff56 (CSF), 006400 (shade mask) and 66cc66 in the
 * frequency ramp, so an emerald tone is used here to stay unambiguous.
 */
var rare_water_vis = {
  palette: ["00e676"],
};

var rare_non_water_vis = {
  palette: ["ff4c95"],
};

/**
 * Temporal structure
 */
var years = [];

for (var year = start_year; year <= end_year; year++) {
  years.push(year);
}

var month_bands = months_ids.map(function (month) {
  return "w_" + month;
});

var full_bands = [];

years.forEach(function (year) {
  months_ids.forEach(function (month) {
    full_bands.push("y" + year + "_m" + month);
  });
});

/**
 * Empty monthly structure
 *
 * Twelve masked placeholder bands. Declared at module level because
 * harmonize_month_bands runs inside a collection map and cannot reach
 * variables scoped to run_processing. Masked values keep missing data out
 * of the temporal-frequency denominator.
 */
var empty_month_image = ee.ImageCollection.fromImages(
  month_bands.map(function (band_name) {
    return ee.Image(0).byte().rename(band_name).selfMask();
  }),
)
  .toBands()
  .rename(month_bands);

/**
 * Load input collection
 *
 * The base collection is filtered first by region and year.
 * Version filtering accepts:
 *
 * - string property: '11'
 * - numeric property: 11
 * - version encoded at the end of system:index
 *
 * The system:index clause requires the separator before the version, so
 * version '11' no longer matches an index ending in '111'.
 */
var base_collection = ee
  .ImageCollection(input_path)
  .filter(ee.Filter.eq("region", region_id))
  .filter(ee.Filter.gte("year", start_year))
  .filter(ee.Filter.lte("year", end_year));

var numeric_version = Number(input_version);

var version_filter = ee.Filter.or(
  ee.Filter.eq("version", input_version),
  ee.Filter.eq("version", numeric_version),
  ee.Filter.stringEndsWith("system:index", "-" + input_version),
);

var collection = base_collection.filter(version_filter);

print("Input collection before version filter:", base_collection);

print("Input collection after version filter:", collection);

/**
 * Validate input
 *
 * Only one scalar is transferred to the client. Processing starts only
 * when at least one matching image exists, preventing geometry() from
 * being called on a null first() result.
 */
collection.size().evaluate(function (collection_size, error) {
  if (error) {
    print("ERROR validating input collection:", error);

    return;
  }

  if (collection_size === 0) {
    print(
      "ERROR: No input images found for region " +
        region_id +
        ", version " +
        input_version +
        " and period " +
        start_year +
        "-" +
        end_year +
        ".",
    );

    print(
      "Check the region, version property and system:index values:",
      base_collection.aggregate_array("system:index"),
    );

    print(
      "Available version values:",
      base_collection.aggregate_array("version"),
    );

    return;
  }

  run_processing(collection);
});

/**
 * Build the temporal stack, filter rare states, and queue annual exports.
 * @param {ee.ImageCollection} input_collection Validated non-empty collection.
 * @returns {void}
 */
function run_processing(input_collection) {
  /**
   * Raster footprint
   *
   * Taken from the union of every input footprint. Deriving it from the
   * first image alone would silently clip the export whenever the annual
   * footprints differ.
   */
  var export_region = input_collection.geometry().bounds();

  /**
   * Harmonize monthly bands
   */
  var harmonized_collection = input_collection.map(harmonize_month_bands);

  /**
   * Report duplicate years so the selected input asset can be verified.
   */
  print("Images per year:", harmonized_collection.aggregate_histogram("year"));

  /**
   * Build temporal stack
   *
   * Sorting before first() makes the choice deterministic when a year
   * holds more than one image.
   */
  var images_list = years.map(function (year) {
    var yearly_collection = harmonized_collection
      .filter(ee.Filter.eq("year", year))
      .sort("system:index");

    var year_image = ee.Image(
      ee.Algorithms.If(
        yearly_collection.size().gt(0),
        yearly_collection.first(),
        empty_month_image.clip(export_region),
      ),
    );

    var band_names = months_ids.map(function (month) {
      return "y" + year + "_m" + month;
    });

    return year_image.select(month_bands).rename(band_names);
  });

  var stacked = ee.ImageCollection.fromImages(images_list)
    .toBands()
    .rename(full_bands);

  print("Temporal stack:", stacked);

  print("Temporal stack bands:", stacked.bandNames());

  /**
   * Global temporal frequency
   */
  var global_frequency = get_global_temporal_frequency(stacked);

  var water_frequency = global_frequency.select("frequency");

  print("Global temporal frequency:", global_frequency);

  /**
   * Frequency diagnostics
   *
   * Global frequency describes the input series, so it is insensitive to
   * rare_percent by construction. It is kept as context.
   *
   * The layer is restricted to pixels holding at least one water
   * observation. gt(0) is used instead of neq(0) because the frequency
   * band is floating point.
   */
  Map.addLayer(
    water_frequency.updateMask(water_frequency.gt(0)),
    frequency_vis,
    "GLOBAL WATER FREQUENCY",
    false,
  );

  Map.addLayer(
    water_frequency.updateMask(water_frequency.gt(rare_threshold_percent)),
    filtered_frequency_vis,
    "GLOBAL WATER FREQUENCY - FILTERED" + threshold_label,
    false,
  );

  /**
   * Global non-water frequency
   *
   * Disabled by default. Non-water frequency is the complement of water
   * frequency, so it is derived on the fly rather than stored as a band,
   * and the mask keeps only pixels holding at least one water
   * observation. The permanently dry pixels it drops carry no
   * information for this filter.
   *
   * Do not delete these commented lines.
   */

  // Map.addLayer(
  //     ee.Image(100).subtract(water_frequency).updateMask(
  //         water_frequency.gt(0)
  //     ),
  //     frequency_vis,
  //     'GLOBAL NON-WATER FREQUENCY',
  //     false
  // );

  /**
   * Rare-state masks
   *
   * These are the layers that respond to rare_percent. A pixel is shown
   * when it holds at least one observation of the given state and that
   * state is rare across the whole series.
   *
   * Both conditions are written against water frequency alone, using the
   * complement for the non-water side.
   */
  var rare_water_mask = water_frequency
    .gt(0)
    .and(water_frequency.lte(rare_threshold_percent))
    .selfMask();

  var rare_non_water_mask = water_frequency
    .lt(100)
    .and(water_frequency.gte(100 - rare_threshold_percent))
    .selfMask();

  Map.addLayer(
    rare_water_mask,
    rare_water_vis,
    "RARE WATER" + threshold_label,
    false,
  );

  Map.addLayer(
    rare_non_water_mask,
    rare_non_water_vis,
    "RARE NON-WATER" + threshold_label,
    false,
  );

  /**
   * Apply temporal-frequency filter
   */
  var corrected_bands = full_bands.map(function (band_name) {
    return correct_single_band(
      band_name,
      stacked,
      water_frequency,
      rare_percent,
    );
  });

  var corrected_image = ee.ImageCollection.fromImages(corrected_bands)
    .toBands()
    .rename(full_bands);

  /**
   * Annual export and preview
   */
  years.forEach(function (year) {
    var year_bands = months_ids.map(function (month) {
      return "y" + year + "_m" + month;
    });

    var image = corrected_image
      .select(year_bands)
      .rename(month_bands)
      .byte()
      .set({
        year: year,
        step: "frequency",
        region: region_id,
        version: output_version,
        country: country,
        frequency_start_year: start_year,
        frequency_end_year: end_year,
        rare_percent: rare_percent,
      });

    var output_name = region_id + "-" + year + "-" + output_version;

    Export.image.toAsset({
      image: image,
      description: output_name,
      assetId: output_path + "/" + output_name,
      pyramidingPolicy: {
        ".default": "sample",
      },
      region: export_region,
      scale: 30,
      maxPixels: 1e13,
    });

    /**
     * Preview
     */
    if (preview.indexOf(year) !== -1) {
      months_ids.forEach(function (month) {
        var layer_suffix = region_id + "-" + year + "-" + month;

        var original = stacked.select("y" + year + "_m" + month);

        var fixed = image.select("w_" + month);

        Map.addLayer(
          original,
          classification_vis,
          "ORI: " + layer_suffix,
          false,
        );

        Map.addLayer(
          fixed,
          classification_vis,
          "FIX: " + layer_suffix + threshold_label,
          false,
        );
      });
    }
  });
}

/**
 * harmonize_month_bands
 * @description
 * Ensures that every annual image contains the complete monthly structure
 * w_01 through w_12. Missing monthly bands are added as masked bands.
 *
 * ee.Algorithms.If is deliberately avoided here: it resolves both branches
 * before choosing one, so select() on an absent band would fail in exactly
 * the case this function exists to handle. Overwriting a full placeholder
 * with whatever bands are present has no such failure mode.
 *
 * @param {ee.Image} image Annual classification image
 * @return {ee.Image} Harmonized annual classification
 */
function harmonize_month_bands(image) {
  image = ee.Image(image);

  var existing_bands = image
    .bandNames()
    .filter(ee.Filter.inList("item", month_bands));

  var output = empty_month_image
    .addBands(image.select(existing_bands), null, true)
    .select(month_bands)
    .clip(image.geometry());

  return output.copyProperties(image, image.propertyNames());
}

/**
 * get_global_temporal_frequency
 * @description
 * Calculates global temporal water frequency using all valid monthly
 * observations.
 *
 * Class 1 is water.
 * Every non-zero value different from 1 is non-water.
 * Class 0 and masked pixels are excluded from the denominator.
 *
 * Frequency:
 *
 *     water observations / valid observations * 100
 *
 * @param {ee.Image} stacked_image Complete temporal classification stack
 * @return {ee.Image} Frequency and observation-count bands
 */
function get_global_temporal_frequency(stacked_image) {
  stacked_image = ee.Image(stacked_image);

  var valid = stacked_image.neq(0);

  /**
   * eq(1) already implies neq(0), so no validity term is needed here.
   */
  var water_observations = stacked_image
    .eq(1)
    .reduce(ee.Reducer.sum())
    .rename("water_observations")
    .uint16();

  var valid_observations = valid
    .reduce(ee.Reducer.sum())
    .rename("valid_observations")
    .uint16();

  var frequency = water_observations
    .divide(valid_observations)
    .multiply(100)
    .updateMask(valid_observations.gt(0))
    .rename("frequency")
    .float();

  return frequency.addBands(water_observations).addBands(valid_observations);
}

/**
 * correct_single_band
 * @description
 * Applies the global binary temporal-frequency filter to one observation.
 *
 * Rare water observations are converted to class 2.
 * Rare non-water observations are converted to class 1.
 * No-data observations remain unchanged.
 *
 * Non-water frequency is the complement of water frequency, so the
 * non-water rule is expressed as water frequency at or above
 * 100 - threshold. Both conditions are evaluated against the original
 * observation before either rewrite is applied, so the two rules cannot
 * cascade.
 *
 * @param {string} band_name Temporal band name
 * @param {ee.Image} stacked_image Complete temporal stack
 * @param {ee.Image} water_frequency_image Water frequency in percent
 * @param {number} rare_fraction Rare-state threshold from 0 to 0.5.
 * @return {ee.Image} Corrected temporal observation
 */
function correct_single_band(
  band_name,
  stacked_image,
  water_frequency_image,
  rare_fraction,
) {
  var rare_threshold = rare_fraction * 100;

  var selected = stacked_image.select(band_name);

  var selected_valid = selected.neq(0);

  var selected_is_water = selected.eq(1);

  var rare_water = selected_valid
    .and(selected_is_water)
    .and(water_frequency_image.lte(rare_threshold));

  var rare_non_water = selected_valid
    .and(selected_is_water.not())
    .and(water_frequency_image.gte(100 - rare_threshold));

  return selected
    .where(rare_water, 2)
    .where(rare_non_water, 1)
    .rename(band_name);
}
