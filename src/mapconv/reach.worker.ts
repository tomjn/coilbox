import { cutOffStarts, type ReachJob } from "./playability";

/** Finds one map's cut off starts and posts them back, or the error. */
self.onmessage = (event: MessageEvent<ReachJob>) => {
  try {
    self.postMessage({ result: cutOffStarts(event.data) });
  } catch (err) {
    self.postMessage({
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
