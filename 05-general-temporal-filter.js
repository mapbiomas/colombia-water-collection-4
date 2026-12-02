/**
 * @fileoverview Smooth the continuous monthly classification series for
 * MapBiomas Colombia Water Collection 4. Apply a neighbor-agreement rule
 * across months and year boundaries, replace remaining class-0 pixels with
 * the non-zero temporal mode where available, and export annual images.
 */

/**
 * Run settings for the grid cell, versions, processing years, and previews.
 */
var region_id = "ID53";

var input_version = "22";

var output_version = "33";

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

var preview = [1985, 2000, 2024];

/**
 * Grid and temporal-filter collections. The input and output folders are
 * shared, with the versions distinguishing the two passes.
 */
var regions_asset =
  "projects/mapbiomas-colombia/assets/WATER/COLLECTION-4/AUXILIARY/VECTORS/1-deg-grid";

var input_path =
  "projects/mapbiomas-colombia/assets/WATER/COLLECTION-4/temporal-filter";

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

// Apply selfMask to ignore 0s when computing the temporal mode
var temporal_mode = stacked.selfMask().reduce(ee.Reducer.mode()).rename("mode");

print("Temporal mode", temporal_mode);

/**
 * Correct interior bands and then the two endpoints before exporting by year.
 */
var middle_corrected_collection = ee.ImageCollection(
  fullBands.map(middle_filter),
);

var corrected_image_middle = middle_corrected_collection
  .toBands()
  .rename(fullBands);

var corrected_image = extremes_filter(corrected_image_middle);

years.forEach(function (year) {
  var year_bands = processing_months.map(function (month) {
    return "y" + year + "_m" + month;
  });

  var year_image = corrected_image.select(year_bands);

  var image = year_image.rename(month_bands).byte().set({
    year: year,
    step: "temporal-filter",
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
 * Replace interior pixels where adjacent months agree on class 1 or 2,
 * then fill remaining class-0 pixels with the temporal mode. Leave the
 * first and last bands for the endpoint pass.
 * @param {string} bandName Temporal band name, such as y2000_m03.
 * @returns {ee.Image} Single-band classification after the interior pass.
 */
function middle_filter(bandName) {
  var bandNames = stacked.bandNames();

  var index = bandNames.indexOf(bandName);

  var nBands = bandNames.size();

  var isEdge = ee
    .Number(index)
    .eq(0)
    .or(ee.Number(index).eq(nBands.subtract(1)));

  var corrected = ee.Algorithms.If(
    isEdge,
    stacked.select([bandName]),
    (function () {
      var prevBand = bandNames.get(ee.Number(index).subtract(1));

      var nextBand = bandNames.get(ee.Number(index).add(1));

      var prev = stacked.select([prevBand]);

      var curr = stacked.select([bandName]);

      var next = stacked.select([nextBand]);

      // Correct toward any class in {1, 2} where neighboring bands agree
      // This prevents 0 from propagating
      var neighbors_agree = prev.eq(next).and(prev.eq(1).or(prev.eq(2)));

      var filtered = curr.where(neighbors_agree, prev);

      // Replace remaining 0s with temporal mode
      filtered = filtered.where(filtered.eq(0), temporal_mode);

      return filtered.rename(bandName);
    })(),
  );

  return ee.Image(corrected).rename(bandName);
}

/**
 * Correct the first and last months using agreement between their two inner
 * neighbors, then fill remaining class-0 endpoint pixels with the mode.
 * @param {ee.Image} image Chronological stack after the interior pass.
 * @returns {ee.Image} Stack with both endpoints corrected in the same order.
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

  // Correct if the two inner neighbors agree on class {1, 2}
  var first_neighbors_agree = second
    .eq(third)
    .and(second.eq(1).or(second.eq(2)));

  var first_fixed = first.where(first_neighbors_agree, second);

  first_fixed = first_fixed
    .where(first_fixed.eq(0), temporal_mode)
    .rename([first_band]);

  // Last month
  var last_band = bandnames.get(n_bands.subtract(1));

  var penultimate_band = bandnames.get(n_bands.subtract(2));

  var antepenultimate_band = bandnames.get(n_bands.subtract(3));

  var last = image.select([last_band]);

  var penultimate = image.select([penultimate_band]);

  var antepenultimate = image.select([antepenultimate_band]);

  // Correct if the two inner neighbors agree on class {1, 2}
  var last_neighbors_agree = penultimate
    .eq(antepenultimate)
    .and(penultimate.eq(1).or(penultimate.eq(2)));

  var last_fixed = last.where(last_neighbors_agree, penultimate);

  last_fixed = last_fixed
    .where(last_fixed.eq(0), temporal_mode)
    .rename([last_band]);

  // Rebuild image with corrected edge bands
  var middle_bands = bandnames.slice(1, n_bands.subtract(1));

  var middle = image.select(middle_bands);

  return first_fixed.addBands(middle).addBands(last_fixed);
}
