// Width, height and length in elmos of the blocks that stand in for units. A commander is 45 high.
export const UNIT_SIZES = {
  crawler: [19, 16, 25],
  "light-walker": [22, 31, 22],
  walker: [28, 35, 18],
  "short-vehicle": [32, 29, 37],
  vehicle: [54, 24, 68],
  "long-vehicle": [55, 26, 101],
  commander: [46, 45, 28],
  "heavy-commander": [135, 126, 85],
};
// The same for buildings on a metal spot or a vent, named by their footprint in squares of 16 elmos. Measured from models in free games.
export const BUILDING_SIZES = {
  "extractor-2x2": [38, 21, 41],
  "extractor-3x3": [52, 27, 51],
  "extractor-4x4": [50, 27, 50],
  "extractor-4x4-large": [63, 66, 63],
  "extractor-5x5": [80, 50, 80],
  "extractor-7x7": [132, 87, 132],
  "geothermal-plant": [130, 91, 129],
};
