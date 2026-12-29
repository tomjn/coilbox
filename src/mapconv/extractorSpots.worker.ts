import { type SpotJob, spotFaults } from "./extractorSpots";

/** Tests a map's metal spots and posts what is wrong back, or the error. */
self.onmessage = (event: MessageEvent<SpotJob>) => {
  try {
    self.postMessage({ result: spotFaults(event.data) });
  } catch (err) {
    self.postMessage({
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
