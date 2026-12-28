import { plantForestOffThread } from "../../landJobs";
import { createLandWork, useLandWork } from "../landWork";
import type { ForestPlantInput, PlantedForest } from "./plant";

/**
 * The forest of a map, planted in the land worker. A failed planting leaves
 * the map without trees rather than without a map.
 */
const planting = createLandWork<ForestPlantInput, PlantedForest>(
  (input) => plantForestOffThread(input),
  (err) => console.warn("The forest could not be planted.", err),
);

/** Forgets the last forest planted. For tests. */
export const forgetPlantedForest = planting.forget;

/** `pending` is true until the forest is in. */
export const usePlantedForest = (input: ForestPlantInput | undefined) =>
  useLandWork(planting, input);
