import { buildLand, type LandRequest } from "./generatedLand";

/** Builds one new map's land per message and posts it back, or the error. */
self.onmessage = (event: MessageEvent<{ id: number; job: LandRequest }>) => {
  const { id, job } = event.data;
  try {
    const result = buildLand(job);
    self.postMessage(
      { id, result },
      {
        transfer: [
          result.heights.buffer as ArrayBuffer,
          result.picture.buffer as ArrayBuffer,
        ],
      },
    );
  } catch (err) {
    self.postMessage({
      id,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
