/**
 * @fileoverview Apply temporal consistency checks to gap-filled monthly
 * classifications for MapBiomas Colombia Water Collection 4. Process bands
 * in calendar-month groups. The interior pass uses adjacent bands in the
 * full chronological stack, while the endpoint pass uses the two inner
 * years in each calendar-month group. Export twelve monthly bands per year.
 */

/**
 * Run settings for the grid cell, versions, processing years, and previews.
 */
var region_id = "ID53";

var input_version = "11";

var output_version = "22";

var years = ee.List.sequence(1985, 2025).getInfo();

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

var preview = [2000, 2013, 2014, 2015];

/**
 * Grid, gap-fill inputs, and temporal-filter outputs in Earth Engine.
 */
var regions_asset =
  "projects/mapbiomas-colombia/assets/WATER/COLLECTION-4/AUXILIARY/VECTORS/1-deg-grid";

var input_path =
  "projects/mapbiomas-colombia/assets/WATER/COLLECTION-4/gapfill";

var output_path =
  "projects/mapbiomas-colombia/assets/WATER/COLLECTION-4/temporal-filter";

var classification_vis_parameters = {
  min: 0,
  max: 3,
  palette: "black,1965d6,e8e8e8,red",
};

/**
 * Load image collection filtered by region_id
 */
var month_bands = processing_months.map(function (m) {
  return "w_" + m;
});

var composed_bands = years.map(function (year) {
  var band = processing_months.map(function (month) {
    return "y" + year + "_m" + month;
  });

  return band;
});

var fullBands = ee.List(composed_bands).flatten().getInfo();

var collection = ee
  .ImageCollection(input_path)
  .filter(ee.Filter.stringEndsWith("system:index", input_version))
  .filter(ee.Filter.stringContains("system:index", region_id))
  .select(month_bands);

print("Input data", collection);

/**
 * Define working region
 */
var regions = ee.FeatureCollection(regions_asset);

var region = regions.filter(ee.Filter.eq("grid_name", region_id));

/**
 * Stack all bands across the time series into a single multiband image
 */
var images_list = years.map(function (year) {
  // Filter image for the given year (assumes 1 image per year with 12 bands)
  // Rename its 12 bands to yYYYY_m01..m12
  var image = collection.filter(ee.Filter.eq("year", year));

  var year_image = ee.Image(image.first());

  var band_names = processing_months.map(function (month) {
    return "y" + year + "_m" + month;
  });

  var renamed = year_image.rename(band_names);

  return renamed;
});

var stacked = ee.Image(images_list);

/**
 * Compute and print the non-zero temporal modes by calendar month. The
 * current filter functions do not use these modes as replacements.
 */
var temporal_modes_list = processing_months.map(function (month) {
  var regex = ".*_m" + month;

  return stacked
    .select(regex)
    .selfMask()
    .reduce(ee.Reducer.mode())
    .rename("mode_m" + month);
});

// We use an ImageCollection + toBands + regexpRename to safely
// stack the modes without index prefixes
var temporal_mode = ee
  .ImageCollection(temporal_modes_list)
  .toBands()
  .regexpRename("^[0-9]+_(.*)", "$1");

print("Temporal mode (monthly)", temporal_mode);

/**
 * Correct bands in calendar-month groups, then reassemble the annual exports.
 * Interior comparisons use the original full stack. Endpoint comparisons
 * use the corrected stack for the current calendar month.
 */
var monthly_corrected_list = processing_months.map(function (month) {
  // Group all years for this specific month (e.g. y1985_m01, y1986_m01...)
  var current_month_bands = years.map(function (year) {
    return "y" + year + "_m" + month;
  });

  var month_bands_ee = ee.List(current_month_bands);

  var month_mode = temporal_mode.select("mode_m" + month);

  var middle_corrected_collection = ee.ImageCollection(
    month_bands_ee.map(function (bandName) {
      return middle_filter(bandName, month_bands_ee, month_mode);
    }),
  );

  // Safely convert collection to bands.
  // Explicitly stripping the "0_" prefixes using regexpRename
  // to avoid alphabet-sorting bugs
  var corrected_image_middle = middle_corrected_collection
    .toBands()
    .regexpRename("^[0-9]+_(.*)", "$1");

  var corrected_image_extremes = extremes_filter(
    corrected_image_middle,
    month_bands_ee,
    month_mode,
  );

  return corrected_image_extremes;
});

// Remove collection index prefixes so annual exports can select bands by name.
var corrected_image = ee
  .ImageCollection(monthly_corrected_list)
  .toBands()
  .regexpRename("^[0-9]+_(.*)", "$1");

years.forEach(function (year) {
  var year_bands = processing_months.map(function (month) {
    return "y" + year + "_m" + month;
  });

  var year_image = corrected_image.select(year_bands);

  var image = year_image.rename(month_bands).byte().set({
    year: year,
    step: "monthly-temporal-filter",
    version: output_version,
  });

  // Export the processed classification image as a GEE asset
  var output_name = region_id + "-" + year + "-" + output_version;

  Export.image.toAsset({
    image: image,
    description: output_name,
    assetId: output_path + "/" + output_name,
    pyramidingPolicy: { ".default": "mode" },
    region: region.geometry().bounds(),
    scale: 30,
    maxPixels: 1e13,
  });

  // Preview
  if (preview.indexOf(year) !== -1) {
    processing_months.forEach(function (month) {
      var original = stacked.select("y" + year + "_m" + month);

      var fixed = image.select("w_" + month);

      Map.addLayer(
        original,
        classification_vis_parameters,
        "ORIGINAL: month " + month + "-" + year,
        false,
      );

      Map.addLayer(
        fixed,
        classification_vis_parameters,
        "FILTERED: month " + month + "-" + year,
        false,
      );
    });
  }
});

/**
 * Replace pixels with class 0, 1, or 2 when the preceding and following
 * bands in the full chronological stack agree on class 1 or 2. Leave the
 * first and last bands of the full stack unchanged during this pass.
 * @param {ee.String} bandName Temporal band name, such as y2000_m03.
 * @returns {ee.Image} Single-band classification after the interior pass.
 */
function middle_filter(bandName) {
  var bandNames = stacked.bandNames();

  var currentBand = ee.String(bandName);

  var index = bandNames.indexOf(currentBand);

  var nBands = bandNames.size();

  var isEdge = ee
    .Number(index)
    .eq(0)
    .or(ee.Number(index).eq(nBands.subtract(1)));

  var corrected = ee.Algorithms.If(
    isEdge,

    // Edge bands remain unchanged
    stacked.select(ee.List([currentBand])),

    (function () {
      var prevIdx = ee.Number(index).subtract(1);

      var nextIdx = ee.Number(index).add(1);

      var prevBand = ee.String(bandNames.get(prevIdx));

      var nextBand = ee.String(bandNames.get(nextIdx));

      var prev = stacked.select(ee.List([prevBand]));

      var curr = stacked.select(ee.List([currentBand]));

      var next = stacked.select(ee.List([nextBand]));

      // Allow corrections to classes 0, 1, and 2 using class 1 or 2.
      var neighbors_agree = curr
        .lte(2)
        .and(prev.eq(next))
        .and(prev.eq(1).or(prev.eq(2)));

      var filtered = curr.where(neighbors_agree, prev);

      return filtered.rename(ee.List([currentBand]));
    })(),
  );

  return ee.Image(corrected).rename(ee.List([currentBand]));
}

/**
 * Fill class-0 pixels in the first or last year of a calendar-month group
 * when the two inner years agree on class 1 or 2.
 * @param {ee.Image} image One calendar month's stack after the interior pass.
 * @returns {ee.Image} Stack with both endpoints corrected in year order.
 */
function extremes_filter(image) {
  var bandnames = image.bandNames();

  var n_bands = bandnames.size();

  // First month
  var first_band = bandnames.get(0);

  var second_band = bandnames.get(1);

  var third_band = bandnames.get(2);

  var first = image.select([first_band]);

  var second = image.select([second_band]);

  var third = image.select([third_band]);

  // Only fill no-data pixels (first == 0); never propagate 0 as a replacement
  var first_neighbors_agree = first
    .eq(0)
    .and(second.eq(third))
    .and(second.eq(1).or(second.eq(2)));

  var first_fixed = first
    .where(first_neighbors_agree, second)
    .rename([first_band]);

  // Last month
  var last_band = bandnames.get(n_bands.subtract(1));

  var penultimate_band = bandnames.get(n_bands.subtract(2));

  var antepenultimate_band = bandnames.get(n_bands.subtract(3));

  var last = image.select([last_band]);

  var penultimate = image.select([penultimate_band]);

  var antepenultimate = image.select([antepenultimate_band]);

  // Only fill no-data pixels (last == 0); never propagate 0 as a replacement
  var last_neighbors_agree = last
    .eq(0)
    .and(penultimate.eq(antepenultimate))
    .and(penultimate.eq(1).or(penultimate.eq(2)));

  var last_fixed = last
    .where(last_neighbors_agree, penultimate)
    .rename([last_band]);

  // Rebuild image with corrected edge bands
  var middle_bands = bandnames.slice(1, n_bands.subtract(1));

  var middle = image.select(middle_bands);

  return first_fixed.addBands(middle).addBands(last_fixed);
}
