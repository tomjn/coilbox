import { landmarkModelsOffThread } from "../../landJobs";
import { createLandWork, useLandWork } from "../landWork";
import {
  buildLandmarkModels,
  type LandmarkModel,
  type LandmarkModelInput,
} from "./models";

/**
 * The landmarks of a map, made in a worker. If the worker cannot, they are made
 * here, which holds the page up but draws the same map. If they cannot be made
 * at all, the map opens with a town at each of those locations.
 */
const making = createLandWork<LandmarkModelInput, LandmarkModel[]>(
  (input) => landmarkModelsOffThread(input),
  (err) => console.warn("The landmarks could not be built.", err),
  { onPage: (input) => buildLandmarkModels(input), weakly: true },
);

/** Forgets the last landmarks made. For tests. */
export const forgetLandmarkModels = making.forget;

/** `pending` is true until the landmarks are in. */
export const useLandmarkModels = (input: LandmarkModelInput | undefined) =>
  useLandWork(making, input);
