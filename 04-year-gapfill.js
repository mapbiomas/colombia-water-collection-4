/**
 * @fileoverview Fill remaining gaps within one year for MapBiomas Colombia
 * Water Collection 4. Propagate valid observations between months of a
 * gap-filled annual image and export the twelve monthly bands as a new
 * version in the gapfill collection.
 */

/**
 * Run settings for the grid cell, target year, input and output versions,
 * and Landsat preview month.
 */
var year = 2024;

var region_id = "ID37";

var inputVersion = "11";

var outputVersion = "22";

var preview = "01";

var cloud_cover_percent = 50;

var spacecraft = null;

/**
 * Read and write versioned images in the gapfill collection. The shared
 * water module supplies imagery for the preview.
 */
var input_asset =
  "projects/mapbiomas-colombia/assets/WATER/COLLECTION-4/gapfill";

var output_asset =
  "projects/mapbiomas-colombia/assets/WATER/COLLECTION-4/gapfill";

var input_name = region_id + "-" + year + "-" + inputVersion;

var output_name = region_id + "-" + year + "-" + outputVersion;

var water_api = require("users/ejvalero/water:00-api.js");

/**
 * Month order and band names for the selected year.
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

var processing_bands = processing_months.map(function (month) {
  return "w_" + month;
});

// Description of the classification version.
var classification_version_description = [
  "### Classification Version Description",
  "- **Description**: Apply gap fill filter to improve land cover classification.",
  "- **Classification Version**: {input_version}",
  "- **Filtered Version**: {output_version}",
  "- **Region ID**: {region_id}",
];

/**
 * Load the input asset and assign the expected monthly band names.
 */
var input_path = input_asset + "/" + input_name;

var classification = ee.Image(input_path);

classification = classification.select(
  classification.bandNames(),
  processing_bands,
);

print("Input classification", classification);

/**
 * Build the Landsat mosaic for the preview month.
 */
var region = ee.FeatureCollection(classification.geometry().bounds());

var start = ee.Date.fromYMD(year, Number(preview), 1);

var finish = start.advance(1, "month");

var images = water_api.get_collection(
  region,
  cloud_cover_percent,
  spacecraft,
  start,
  finish,
);

var mosaic = images.median();

/**
 * Mask class 0, fill gaps in both directions within the year, and restore
 * any remaining gaps to class 0.
 */
var months_index = ee.List.sequence(0, processing_months.length - 1);

var forward_filled = forward_fill(classification.selfMask());

var fully_filled = backward_fill(forward_filled).unmask(0).clip(region);

print("output classification", fully_filled);

/**
 * Export the 30 m result as <grid>-<year>-<output version>.
 */
var classification_filtered = fully_filled
  .set("description", classification_version_description.join("\n"))
  .set("version", outputVersion)
  .set("step", "gap_fill");

// Export the processed classification image as a GEE asset
Export.image.toAsset({
  image: classification_filtered,
  description: output_name,
  assetId: output_asset + "/" + output_name,
  pyramidingPolicy: { ".default": "sample" },
  region: classification.geometry().bounds(),
  scale: 30,
  maxPixels: 1e13,
});

/**
 * Visualize
 */
var palette = ["#000", "1965d6", "lightgrey"];

var vis = { bands: "w_" + preview, min: 0, max: 2, palette: palette };

Map.addLayer(
  mosaic,
  { min: 0, max: 400, bands: "swir1,nir,red" },
  "MOSAIC: w_" + preview,
  false,
);

Map.addLayer(
  classification.unmask(0).clip(region),
  vis,
  "classification: " + preview,
  false,
);

Map.addLayer(classification_filtered, vis, "gap filled: " + preview, false);

/**
 * Fill a masked monthly band from the preceding filled band in the pass.
 * @param {ee.Number} current_year_index Position of the month in the stack.
 * @param {ee.Dictionary} obj Accumulator containing the base and filled stacks.
 * @returns {ee.Dictionary} Accumulator with the newly filled month appended.
 */
function gap_fill(current_year_index, obj) {
  obj = ee.Dictionary(obj);

  // Get the preceding month index in the active pass.
  var previous_year_index = ee.Number(current_year_index).subtract(1);

  // Read the filled and original stacks from the accumulator.
  var image_filled = ee.Image(obj.get("image_filled"));
  var image_base = ee.Image(obj.get("image_base"));

  // Select the current month and the preceding filled month.
  var current_image = image_base.select([ee.Number(current_year_index)]);
  var previous_image_filled = image_filled.select([previous_year_index]);

  // Fill the current month's gaps and append its band to the result.
  var current_filled = current_image.unmask(previous_image_filled);

  obj = obj.set("image_filled", image_filled.addBands(current_filled));

  return obj;
}

/**
 * Propagate observations from earlier to later months within the year.
 * @param {ee.Image} image January–December stack with gaps masked.
 * @returns {ee.Image} Monthly stack after the forward pass.
 */
function forward_fill(image) {
  // Seed the pass with January.
  var first = image.select([0]);

  // Iterate to fill missing bands
  var result = months_index.slice(1).iterate(gap_fill, {
    image_filled: first,
    image_base: image,
  });

  // Extract the final result (all bands)
  return ee.Image(ee.Dictionary(result).get("image_filled"));
}

/**
 * Propagate observations from later to earlier months to fill remaining gaps.
 * @param {ee.Image} image Monthly stack after the forward pass.
 * @returns {ee.Image} Filled stack restored to January–December order.
 */
function backward_fill(image) {
  // Reverse the order of the bands
  image = image.select(months_index.reverse());

  // Seed the reversed pass with December.
  var last = image.select([0]);

  // Continue from November toward January.
  var result = months_index.slice(1).iterate(gap_fill, {
    image_filled: last,
    image_base: image,
  });

  // Extract the final result (all bands)
  // Reverse the order of the bands back to the original
  return ee
    .Image(ee.Dictionary(result).get("image_filled"))
    .select(months_index.reverse());
}
