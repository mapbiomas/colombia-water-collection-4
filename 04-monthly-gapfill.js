/**
 * @fileoverview Fill gaps for MapBiomas Colombia Water Collection 4 by
 * processing each calendar month independently across years. Propagate
 * observations forward and then backward, and export one image per year
 * with monthly bands w_01 through w_12.
 */

/**
 * Run settings for the grid cell, year range, input and output versions,
 * and preview years.
 */
var country = "Colombia";

var region_id = "ID53";

var input_version = "11";

var output_version = "11";

var years = ee.List.sequence(1985, 2025).getInfo();

var preview_years = [1997, 2013, 2014, 2020];

/**
 * Classification input, gap-filled output, and grid assets.
 */
var input_asset =
  "projects/mapbiomas-colombia/assets/WATER/COLLECTION-4/classification";

var output_asset =
  "projects/mapbiomas-colombia/assets/WATER/COLLECTION-4/gapfill";

var regions_asset =
  "projects/mapbiomas-colombia/assets/WATER/COLLECTION-4/AUXILIARY/VECTORS/1-deg-grid";

/**
 * Calendar months and canonical band names used for every year.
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

/**
 * Regions
 */
var regions = ee.FeatureCollection(regions_asset);

var region = regions.filterMetadata("grid_name", "equals", region_id);

/**
 * Load matching classifications and supply zero-valued missing month bands.
 */
var input_collection = ee
  .ImageCollection(input_asset)
  .filter(
    ee.Filter.and(
      ee.Filter.eq("region", region_id),
      ee.Filter.stringEndsWith("system:index", input_version),
      ee.Filter.inList("year", years),
    ),
  )
  .map(harmonize_bands);

var empty_images = processing_months.map(function (month) {
  return ee
    .Image(0)
    .byte()
    .rename("w_" + month);
});

var empty_image = ee.Image(empty_images);

var harmonized_collection = input_collection.map(function (image) {
  var output = empty_image.addBands(image, null, true);

  return output.copyProperties(image);
});

/**
 * Mask class 0 and propagate observations across years for each month.
 */
var years_index = ee.List.sequence(0, years.length - 1);

var monthly_filled = processing_months.map(function (month) {
  // Get monthly input image stack
  var input_image = get_month_stack(harmonized_collection, month);

  // Apply gap fill to the created stack
  var backward_filled = forward_fill(input_image.selfMask());

  var fully_filled = backward_fill(backward_filled);

  return fully_filled;
});

/**
 * Reassemble the monthly results for each year, encode remaining gaps as
 * class 0, and export a 30 m image to the configured gapfill collection.
 */
var annuals = years.map(function (year) {
  // Extraemos la posicion del año exacto
  var year_index = years.indexOf(year);

  // For each month, get the current band and rename it to 'w_{month}'
  var monthly_bands = processing_months.map(function (month) {
    var month_index = processing_months.indexOf(month);

    var image = ee.Image(monthly_filled[month_index]);

    // Seleccion segura por indice numérico (evita fallos de strings no mapeados)
    var selected_band = image.select([year_index], ["w_" + month]);

    return selected_band;
  });

  var annual_filled = ee.Image(monthly_bands);

  var output = annual_filled.byte().unmask(0).set({
    year: year,
    version: output_version,
    region: region_id,
    pais: country,
    step: "gapfill",
  });

  // Export data
  var output_name = region_id + "-" + year + "-" + output_version;

  Export.image.toAsset({
    image: output,
    description: output_name,
    assetId: output_asset + "/" + output_name,
    pyramidingPolicy: { ".default": "mode" },
    region: region,
    scale: 30,
    maxPixels: 1e13,
  });

  return output;
});

/**
 * Preview
 */
var annuals_collection = ee.ImageCollection(annuals);

var palette = [
  "black", // ID 0 no-data
  "1965d6", // ID 1 agua
  "e8e8e8", // ID 2 no-agua
  "red", // ID 3 centros-poblados lulc
  "ff4c95", // ID 4 mndwi // rosa
  "83ff56", // ID 5 csf, // verde limon
  "purple", // ID 6 awei
  "cyan", // ID 7 ndvi
  "coral", // ID 8 gv
  "pink", // ID 9 hand
  "darkgreen", // ID 10 shademask
];

var classification_vis_parameters = {
  min: 0,
  max: palette.length - 1,
  palette: palette,
};

preview_years.forEach(function (preview) {
  processing_months.forEach(function (month) {
    var selector = "w_" + month;

    var subfix = "-" + preview + "-" + month;

    // CORRECCIÓN: Leemos de la colección armonizada que ya tiene todas las bandas garantizadas
    var year_input = harmonized_collection.filterMetadata(
      "year",
      "equals",
      preview,
    );

    var month_input = ee
      .Image(
        ee.Algorithms.If(
          year_input.size().gt(0),
          year_input.first().select(selector),
          ee.Image(0).byte(),
        ),
      )
      .clip(region);

    var year_result = annuals_collection.filterMetadata(
      "year",
      "equals",
      preview,
    );

    var month_result = ee
      .Image(
        ee.Algorithms.If(
          year_result.size().gt(0),
          year_result.first().select(selector),
          ee.Image(0).byte(),
        ),
      )
      .clip(region);

    Map.addLayer(
      month_input,
      classification_vis_parameters,
      "WATER " + subfix,
      false,
    );

    Map.addLayer(
      month_result,
      classification_vis_parameters,
      "FILLED " + subfix,
      false,
    );
  });
});

print("Input Harmonized", harmonized_collection);

print("Output", annuals_collection);

/**
 * Normalize single-digit month bands such as w_1 to w_01.
 * @param {ee.Image} image Annual classification image.
 * @returns {ee.Image} Classification with zero-padded month bands.
 */
function harmonize_bands(image) {
  var original_bands = image.bandNames();

  var updated_bands = original_bands.map(function (band) {
    var parts = ee.String(band).split("_");

    var prefix = ee.String(parts.get(0));

    var number = ee.String(parts.get(1));

    var padded = ee.Algorithms.If(
      number.length().eq(1),
      ee.String("0").cat(number),
      number,
    );

    return prefix.cat("_").cat(ee.String(padded));
  });

  return image.select(original_bands, updated_bands);
}

/**
 * Stack one calendar month across the configured years, using a class-0
 * band for any missing year.
 * @param {ee.ImageCollection} collection Annual images with monthly bands.
 * @param {string} month Zero-padded month identifier.
 * @returns {ee.Image} One band per year in the configured order.
 */
function get_month_stack(collection, month) {
  var month_selector = "w_" + month;

  // Mapea los años y construye una lista de imágenes con bandas renombradas
  var filled_images = years.map(function (year) {
    var filtered = collection
      .filter(ee.Filter.eq("year", year))
      .select([month_selector]);

    // Si hay imagen, úsala; si no, usa imagen vacía en tipo Byte
    var image = ee.Image(
      ee.Algorithms.If(
        filtered.size().gt(0),
        filtered.first(),
        ee.Image(0).byte().rename(month_selector),
      ),
    );

    return image.rename(month_selector + "_" + year);
  });

  return ee.ImageCollection(filled_images).toBands();
}

/**
 * Fill a masked band from the preceding filled band in the current pass.
 * @param {ee.Number} current_year_index Position of the next band to fill.
 * @param {ee.Dictionary} obj Accumulator containing the base and filled stacks.
 * @returns {ee.Dictionary} Accumulator with the newly filled band appended.
 */
function gap_fill(current_year_index, obj) {
  // Get the previous year index as an integer
  obj = ee.Dictionary(obj);

  var previous_year_index = ee.Number(current_year_index).subtract(1);

  // Get the previous and base image with all the bands
  var image_filled = ee.Image(obj.get("image_filled"));

  var image_base = ee.Image(obj.get("image_base"));

  // Get the current and previous year image
  var current_image = image_base.select([ee.Number(current_year_index)]);

  var previous_image_filled = image_filled.select([previous_year_index]);

  // Fill the missing values in the current year image
  // Then, set the object with the previous and current year image
  var current_filled = current_image.unmask(previous_image_filled);

  obj = obj.set("image_filled", image_filled.addBands(current_filled));

  return obj;
}

/**
 * Propagate observations from earlier to later years for one calendar month.
 * @param {ee.Image} image Chronological stack with gaps masked.
 * @returns {ee.Image} Stack after the forward pass.
 */
function forward_fill(image) {
  // Get the first year image
  var first = image.select([0]);

  // Iterate to fill missing bands
  var result = years_index
    .slice(1)
    .iterate(gap_fill, { image_filled: first, image_base: image });

  // Extract the final result (all bands)
  return ee.Image(ee.Dictionary(result).get("image_filled"));
}

/**
 * Propagate observations from later to earlier years to fill remaining gaps.
 * @param {ee.Image} image Stack after the forward pass.
 * @returns {ee.Image} Filled stack restored to chronological year order.
 */
function backward_fill(image) {
  // Reverse the order of the bands
  image = image.select(years_index.reverse());

  // Get the last year image
  var last = image.select([0]);

  // Iterate to fill missing bands
  // The first band is the last year, so we start from the second band
  // and iterate backwards
  var result = years_index
    .slice(1)
    .iterate(gap_fill, { image_filled: last, image_base: image });

  // Extract the final result (all bands)
  // Reverse the order of the bands back to the original
  return ee
    .Image(ee.Dictionary(result).get("image_filled"))
    .select(years_index.reverse());
}
