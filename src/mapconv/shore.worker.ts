import { type ShoreJob, shoreNear } from "./shore";

/** Works out how close the waterline is and posts that back, or the error. */
self.onmessage = (event: MessageEvent<ShoreJob>) => {
  try {
    self.postMessage({ result: shoreNear(event.data) });
  } catch (err) {
    self.postMessage({
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
