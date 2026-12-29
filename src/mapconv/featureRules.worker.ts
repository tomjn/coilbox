import { type FeatureJob, featuresOf } from "./featureRules";

/** Works out what the rules of Automatic features make and posts that back, or the error. */
self.onmessage = (event: MessageEvent<FeatureJob>) => {
  try {
    self.postMessage({ result: featuresOf(event.data) });
  } catch (err) {
    self.postMessage({
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
