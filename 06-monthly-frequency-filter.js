/**
 * @fileoverview Derive stable classes by calendar month for MapBiomas
 * Colombia Water Collection 4. Count class occurrences across configured
 * years and export the twelve monthly modes that meet the frequency
 * threshold. Use non-zero stable classes to preview corrections to the
 * input series in the Code Editor.
 */

/**
 * Run settings for the grid cell, versions, preview year, percentage
 * threshold, and years to exclude from the frequency calculation.
 */
var country = "Colombia";

var region_id = "ID100";

var input_version = "11";

var output_version = "33";

var frequency_threshold = 90;

var preview = 2024;

var exclude_years = [2011];

/**
 * Map palettes and Earth Engine paths for the gap-filled input, grid, and
 * stable monthly classification export.
 */
var water_palette = ["black", "1965d6", "e8e8e8", "red"];

var water_frequency_palette = [
  "ff0606",
  "ffb60e",
  "faff10",
  "10ff18",
  "10fff5",
  "0ca4ff",
  "1a0aff",
];

var water_vis = { bands: "w_01", min: 0, max: 3, palette: water_palette };

var water_frequency_vis = {
  min: 0,
  max: 41 * 12,
  palette: water_frequency_palette,
};

var input_asset =
  "projects/mapbiomas-colombia/assets/WATER/COLLECTION-4/gapfill";

var output_asset =
  "projects/mapbiomas-colombia/assets/WATER/COLLECTION-4/frequency-filter";

var regions_asset =
  "projects/mapbiomas-colombia/assets/WATER/COLLECTION-4/AUXILIARY/VECTORS/1-deg-grid";

/**
 * Processing and preview years
 */
var processing_months = [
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

var years = ee.List.sequence(1985, 2025).getInfo();

//TODO
// Implementar esta visualizacion: https://code.earthengine.google.com/20f5d28ad47149f1f47718e25e6f23b4?noload=true

/**
 * Load regions
 */
var regions = ee.FeatureCollection(regions_asset);

var region = regions.filter(ee.Filter.eq("grid_name", region_id));

/**
 * Load input collection and filter by region and version
 */
var input_collection = ee
  .ImageCollection(input_asset)
  .filter(ee.Filter.eq("region", region_id))
  .filter(ee.Filter.inList("year", years))
  .filter(ee.Filter.stringEndsWith("system:index", input_version));

/**
 * Generate empty monthly image with bands w_01 to w_12
 */
var empty_images = processing_months.map(function (month) {
  return ee
    .Image(0)
    .byte()
    .rename("w_" + month);
});

var empty_image = ee.Image(empty_images);

/**
 * Harmonize images to always have 12 bands per image (w_01 to w_12)
 */
var harmonized_collection = input_collection.map(function (image) {
  var output = empty_image.addBands(image, null, true);

  return output.copyProperties(image);
});

/**
 * Count class-1 observations across included years and months for preview.
 */
var valid_years_list = years.filter(function (y) {
  return exclude_years.indexOf(y) === -1;
});

var max_obs = valid_years_list.length * processing_months.length;

var water_frequency = harmonized_collection
  .filter(ee.Filter.inList("year", valid_years_list))
  .map(function (image) {
    return image.eq(1).reduce(ee.Reducer.sum()).rename("water_frequency");
  })
  .sum()
  .rename("water_frequency");

/**
 * Stack one calendar month across years. Mask excluded years and represent
 * missing images in included years as class 0.
 * @param {ee.ImageCollection} collection Annual inputs with twelve bands.
 * @param {string} month Zero-padded month identifier.
 * @returns {ee.Image} Monthly stack with one band per configured year.
 */
function get_month_stack(collection, month) {
  var month_selector = "w_" + month;

  var filled_images = years.map(function (year) {
    // Skip excluded years for this month
    var isExcluded = exclude_years.indexOf(year) !== -1;

    var image = ee.Image(
      ee.Algorithms.If(
        isExcluded,
        ee.Image(0).updateMask(ee.Image(0)).rename(month_selector), // Masked empty image
        ee.Algorithms.If(
          collection.filter(ee.Filter.eq("year", year)).size().gt(0),
          collection
            .filter(ee.Filter.eq("year", year))
            .first()
            .select(month_selector),
          ee.Image(0).rename(month_selector),
        ),
      ),
    );

    return image.rename(month_selector + "_" + year);
  });

  return ee.ImageCollection(filled_images).toBands();
}

/**
 * For each month, count occurrences of classes 0–3 and keep the most
 * frequent class only when its count reaches the configured percentage of
 * included years.
 */
var monthly_mode_images = processing_months.map(function (month) {
  // Generate the monthly stack for the current month
  var stack = get_month_stack(harmonized_collection, month);

  // Define class IDs and calculate the frequency of each class
  var classes = [0, 1, 2, 3];

  var class_frequencies = classes.map(function (classValue) {
    var binary_stack = stack.eq(classValue);

    var sum = binary_stack.reduce(ee.Reducer.sum());

    return sum.rename("class_" + classValue);
  });

  var frequencies_image = ee.Image(class_frequencies);

  // Find the class with the highest frequency
  // Note: arrayArgmax returns the index of the maximum value, which equals
  // the class value only because classes are defined as [0, 1, 2, 3]
  var max_freq = frequencies_image.reduce(ee.Reducer.max()).rename("max_freq");

  var mode_class = frequencies_image
    .toArray()
    .arrayArgmax()
    .arrayProject([0])
    .arrayFlatten([["mode_index"]])
    .expression("b(0)", {})
    .rename("mode_class");

  // Calculate frequency threshold and apply it
  var valid_years = years.filter(function (y) {
    return exclude_years.indexOf(y) === -1;
  }).length;

  var threshold = ee.Image((frequency_threshold * valid_years) / 100);

  var final_band = mode_class
    .updateMask(max_freq.gte(threshold))
    .rename("w_" + month);

  return final_band;
});

/**
 * Combine monthly bands into a single image
 */
var frequency_filtered_image = ee.Image(monthly_mode_images).set({
  version: output_version,
  region: region_id,
  pais: country,
  step: "frequency-filter",
});

/**
 * Build the preview series by replacing pixels with unmasked non-zero
 * stable classes from the corresponding month.
 */
var corrected_collection = harmonized_collection.map(function (image) {
  var corrected_bands = processing_months.map(function (month) {
    var band_name = "w_" + month;

    var original = image.select(band_name);

    var freq = frequency_filtered_image.select(band_name);

    // Replace only if freq is valid (not masked) AND not equal to 0
    var replace_condition = freq.mask().and(freq.neq(0));

    var corrected = original.where(replace_condition, freq).rename(band_name);

    return corrected;
  });

  var output_properties = image.propertyNames();

  return ee.Image(corrected_bands).copyProperties(image, output_properties);
});

/**
 * Visualize on the map
 */
var min_frequency = 100 - frequency_threshold;

var original_preview = harmonized_collection
  .filter(ee.Filter.eq("year", preview))
  .first();

var corrected_preview = corrected_collection
  .filter(ee.Filter.eq("year", preview))
  .first();

var frequency_preview = water_frequency.updateMask(
  water_frequency.gt(min_frequency),
);

Map.addLayer(
  frequency_preview,
  water_frequency_vis,
  "Water Frequency (max: " + max_obs + " obs)",
  true,
);

Map.addLayer(original_preview, water_vis, "Original Jan " + preview);

Map.addLayer(corrected_preview, water_vis, "Corrected Jan " + preview);

/**
 * Export the stable monthly classification as <grid>-<threshold>.
 */
Export.image.toAsset({
  image: frequency_filtered_image.byte(),
  description: region_id + "-" + frequency_threshold,
  assetId: output_asset + "/" + region_id + "-" + frequency_threshold,
  region: region.geometry(),
  scale: 30,
  maxPixels: 1e13,
  pyramidingPolicy: { ".default": "mode" },
});
