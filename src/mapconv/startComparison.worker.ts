import { type CompareJob, compareStarts } from "./startComparison";

/** Compares the starts of a map and posts the figures back, or the error. */
self.onmessage = (event: MessageEvent<CompareJob>) => {
  try {
    self.postMessage({ result: compareStarts(event.data) });
  } catch (err) {
    self.postMessage({
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
