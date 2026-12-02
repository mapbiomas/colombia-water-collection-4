/**
 * @fileoverview Apply spectral, terrain, and shade-mask remaps to monthly
 * classifications for MapBiomas Colombia Water Collection 4. Export one
 * versioned image per grid cell and year to classification-clean. When the
 * monthly mosaic is missing, skip the mosaic-based remaps for that month.
 */

/**
 * Run settings. Keep the version arrays aligned with region_ids and check
 * overwrite_asset before exporting to an existing destination.
 */
var year = 2026;

var region_ids = ["ID131"];

var apply_topo_corr = false;

var mosaics_auto = true;

var cloud_cover = 70;

var satellite = null;

var input_versions = ["11"];

var output_versions = ["11"];

var preview_months = ["07"];

var overwrite_asset = true;

/**
 * Remap rules
 *
 * Each rule changes pixels from its source class to its target class when all
 * band values fall within the corresponding inclusive thresholds.
 */
var rules = [
  {
    band_names: ["mndwi"],
    band_values: [[0, 90]],
    from: [1],
    to: [4],
  },
  {
    band_names: ["csf"],
    band_values: [[0, 25]],
    from: [1],
    to: [5],
  },
  {
    band_names: ["awei"],
    band_values: [[-200, 20]],
    from: [1],
    to: [6],
  },
  {
    band_names: ["ndvi"],
    band_values: [[140, 200]],
    from: [1],
    to: [7],
  },
  {
    band_names: ["gv"],
    band_values: [[75, 200]],
    from: [1],
    to: [8],
  },
  {
    band_names: ["hand"],
    band_values: [[50, 150]],
    from: [1],
    to: [9],
  },
];

/**
 * Color palette
 */
var palette = [
  "000000", // 0: no data
  "1965d6", // 1: water
  "e8e8e8", // 2: non-water
  "ff0000", // 3: settlements
  "ff4c95", // 4: MNDWI
  "83ff56", // 5: CSF
  "800080", // 6: AWEI
  "00ffff", // 7: NDVI
  "ff7f50", // 8: GV
  "ffc0cb", // 9: HAND
  "006400", // 10: shade mask
];

/**
 * Asset paths
 */
var input_path =
  "projects/mapbiomas-colombia/assets/WATER/COLLECTION-4/classification";

var output_path =
  "projects/mapbiomas-colombia/assets/WATER/COLLECTION-4/classification-clean";

var shade_mask_asset = "projects/mapbiomas-raisg/MOSAICOS/shademask2_v3";

var hand_mask_asset = "users/gena/global-hand/hand-100";

var canopy_path = "users/potapovpeter/GEDI_V27";

var regions_path =
  "projects/mapbiomas-colombia/assets/WATER/COLLECTION-4/AUXILIARY/VECTORS/1-deg-grid";

var elevation_path = "NASA/NASADEM_HGT/001";

var water_api = require("users/ejvalero/water:00-api.js");

/**
 * Processing configuration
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

var required_mosaic_bands = [
  "blue",
  "swir1",
  "nir",
  "red",
  "ndvi",
  "awei",
  "csf",
  "mndwi",
  "gv",
];

/**
 * Reference data
 */
var regions = ee.FeatureCollection(regions_path).map(set_single_version);

var canopy = ee.ImageCollection(canopy_path).mosaic().rename("canopy");

var shade_mask = ee.Image(shade_mask_asset);

var hand = ee.ImageCollection(hand_mask_asset).mosaic().rename("hand");

var altitude = ee.Image(elevation_path).select("elevation").rename("altitude");

var no_data = ee.Image.cat(
  processing_months.map(function (month) {
    return ee.Image.constant(2).rename("w_" + month);
  }),
);

// The placeholder is fully masked but always exposes the expected band names.
var empty_mosaic = ee.Image.constant(
  required_mosaic_bands.map(function () {
    return 0;
  }),
)
  .rename(required_mosaic_bands)
  .updateMask(ee.Image.constant(0));

/**
 * Visualization settings
 */
var vis_mosaics_rgb = {
  min: 0,
  max: 400,
  bands: ["swir1", "nir", "red"],
};

var vis_mosaics_ndvi = {
  min: 0,
  max: 200,
  bands: ["ndvi"],
  palette: ["ffffff", "f1b555", "66a000", "207401"],
};

var vis_mosaics_awei = {
  min: -200,
  max: 200,
  bands: ["awei"],
  palette: ["ffffff", "f1b555", "17a06d", "207401"],
};

var vis_mosaics_hand = {
  min: 1,
  max: 150,
  palette: [
    "023858",
    "006837",
    "1a9850",
    "66bd63",
    "a6d96a",
    "d9ef8b",
    "ffffbf",
    "fee08b",
    "fdae61",
    "f46d43",
    "d73027",
  ],
};

var vis_mosaics_csf = {
  min: 0,
  max: 200,
  bands: ["csf"],
  palette: ["ffffff", "f1b555", "00a09a", "003d74"],
};

var vis_shade_mask = {
  min: 0,
  max: 1,
  palette: ["000000", "ffffff"],
};

var vis_covers = {
  min: 0,
  max: palette.length - 1,
  palette: palette,
};

/**
 * Prepare processing and preview results
 */
var remaped_regions = apply_remaps(processing_months);

var remaped_preview = apply_remaps(preview_months);

/**
 * Map preview and exports
 */
region_ids.forEach(function (region_id, region_index) {
  var input_name = region_id + "-" + year + "-" + input_versions[region_index];

  var output_name =
    region_id + "-" + year + "-" + output_versions[region_index];

  var region = regions.filterMetadata("grid_name", "equals", region_id);

  var region_mask = region.reduceToImage(["version"], ee.Reducer.first());

  var input = load_region_input(input_name, region_mask);

  print("Input: " + input_name, input);

  preview_months.forEach(function (month) {
    var band = "w_" + month;

    var mosaic_info = get_monthly_mosaic(region, region_mask, month);

    var mosaic = mosaic_info.image
      .addBands(altitude.updateMask(region_mask))
      .addBands(canopy.updateMask(region_mask));

    var selected_input = mask_input_for_mosaic(input.select(band), mosaic_info);

    var selected_output = remaped_preview[region_index].select(band);

    print(
      "Mosaic available: " + region_id + " / " + month,
      mosaic_info.has_mosaic,
    );

    Map.addLayer(mosaic, vis_mosaics_rgb, "MOSAIC: " + band, false);
    Map.addLayer(mosaic, vis_mosaics_ndvi, "NDVI: " + band, false);
    Map.addLayer(mosaic, vis_mosaics_awei, "AWEI: " + band, false);
    Map.addLayer(
      shade_mask.updateMask(region_mask),
      vis_shade_mask,
      "SHADE: " + band,
      false,
    );
    Map.addLayer(mosaic, vis_mosaics_csf, "CSF: " + band, false);
    Map.addLayer(
      hand.updateMask(region_mask),
      vis_mosaics_hand,
      "HAND 100, 30 m",
      false,
    );
    Map.addLayer(selected_input, vis_covers, "INPUT: " + band, true);
    Map.addLayer(selected_output, vis_covers, "OUTPUT: " + band, true);
  });

  Export.image.toAsset({
    image: remaped_regions[region_index]
      .byte()
      .set("step", "remaped by variables"),
    description: output_name,
    assetId: output_path + "/" + output_name,
    scale: 30,
    pyramidingPolicy: { ".default": "mode" },
    maxPixels: 1e13,
    region: region.geometry().bounds(),
    overwrite: overwrite_asset,
  });
});

/**
 * Functions
 */

/**
 * Applies the remapping rules independently to each requested month.
 *
 * @param {Array<string>} target_months Zero-padded months to process.
 * @returns {Array<ee.Image>} One multiband classification image per region.
 */
function apply_remaps(target_months) {
  return region_ids.map(function (region_id, region_index) {
    var input_name =
      region_id + "-" + year + "-" + input_versions[region_index];

    var region = regions.filterMetadata("grid_name", "equals", region_id);

    var region_mask = region.reduceToImage(["version"], ee.Reducer.first());

    var input = load_region_input(input_name, region_mask);

    var local_altitude = altitude.updateMask(region_mask);

    var local_canopy = canopy.updateMask(region_mask);

    var local_hand = hand.updateMask(region_mask);

    var remaped_bands = target_months.map(function (month) {
      var band = "w_" + month;

      var mosaic_info = get_monthly_mosaic(region, region_mask, month);

      var monthly_input = mask_input_for_mosaic(
        input.select(band),
        mosaic_info,
      );

      var remap_image = mosaic_info.image
        .addBands(local_altitude)
        .addBands(local_canopy)
        .addBands(local_hand);

      var remaped = ee.Image(
        ee.Algorithms.If(
          mosaic_info.has_mosaic,
          apply_rules_to_band(monthly_input, band, remap_image),
          monthly_input,
        ),
      );

      remaped = ee.Image(
        ee.Algorithms.If(
          mosaic_info.has_mosaic,
          remaped.where(remaped.eq(1).and(shade_mask.eq(1)), 10),
          remaped,
        ),
      );

      return remaped.rename(band);
    });

    var output = ee.Image.cat(remaped_bands);

    return output.updateMask(output.neq(27));
  });
}

/**
 * Builds a monthly mosaic with stable band names, even for empty collections.
 * The availability flag also handles collections with only a 'constant' band.
 *
 * @param {ee.FeatureCollection} region Selected region.
 * @param {ee.Image} region_mask Region mask.
 * @param {string} month Two-digit month.
 * @returns {{image: ee.Image, has_mosaic: ee.ComputedObject}} Mosaic and availability.
 */
function get_monthly_mosaic(region, region_mask, month) {
  var start = ee.Date.fromYMD(year, Number(month), 1);

  var finish = start.advance(1, "month");

  var images = ee.ImageCollection(
    mosaics_auto
      ? water_api.get_collection_composites(region, start, finish)
      : water_api.get_collection(
          region,
          cloud_cover,
          satellite,
          start,
          finish,
          apply_topo_corr,
        ),
  );

  var raw_mosaic = images.median();

  var has_mosaic = raw_mosaic.bandNames().contains("blue");

  var mosaic = ee
    .Image(
      ee.Algorithms.If(
        has_mosaic,
        raw_mosaic.addBands(empty_mosaic, null, false),
        empty_mosaic,
      ),
    )
    .updateMask(region_mask);

  return {
    image: mosaic,
    has_mosaic: has_mosaic,
  };
}

/**
 * Converts original input band names into the expected monthly band names.
 *
 * @param {string} input_name Name of the input asset.
 * @param {ee.Image} region_mask Region mask.
 * @returns {ee.Image} Masked input with twelve monthly bands.
 */
function load_region_input(input_name, region_mask) {
  var input = ee.Image(input_path + "/" + input_name);

  return input
    .select(input.bandNames(), processing_bands)
    .addBands(no_data, null, false)
    .updateMask(region_mask);
}

/**
 * When a mosaic exists, mark pixels without a blue-band observation as
 * no-data. Retain input values for months without a mosaic.
 *
 * @param {ee.Image} input_band Original monthly classification.
 * @param {Object} mosaic_info Result of get_monthly_mosaic().
 * @returns {ee.Image} Monthly classification with the original band name.
 */
function mask_input_for_mosaic(input_band, mosaic_info) {
  var blue = mosaic_info.image.select("blue").unmask(0);

  return ee.Image(
    ee.Algorithms.If(
      mosaic_info.has_mosaic,
      input_band.where(blue.eq(0), 0),
      input_band,
    ),
  );
}

/**
 * Applies the configured rules in order to a single classification band.
 *
 * @param {ee.Image} input Original monthly input image.
 * @param {string} band_name Monthly output band name.
 * @param {ee.Image} remap_image Mosaic plus auxiliary raster variables.
 * @returns {ee.Image} Reclassified monthly band.
 */
function apply_rules_to_band(input, band_name, remap_image) {
  var band = input.select(band_name);

  rules.forEach(function (rule) {
    var conditions = rule.band_names.map(function (condition_band_name, index) {
      var condition_band = remap_image.select(condition_band_name);

      var thresholds = rule.band_values[index];

      return condition_band
        .gte(thresholds[0])
        .and(condition_band.lte(thresholds[1]));
    });

    var combined_condition = conditions[0];

    for (var index = 1; index < conditions.length; index++) {
      combined_condition = combined_condition.and(conditions[index]);
    }

    rule.from.forEach(function (from_value, index) {
      var rule_mask = band.eq(from_value).and(combined_condition);

      band = band.where(rule_mask, rule.to[index]);
    });
  });

  return band.rename(band_name);
}

/**
 * Adds a stable property used to construct the region mask.
 *
 * @param {ee.Feature} feature Input region feature.
 * @returns {ee.Feature} Region with version equal to one.
 */
function set_single_version(feature) {
  return feature.set("version", 1);
}
