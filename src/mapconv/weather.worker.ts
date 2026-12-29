import { type WeatherJob, weathered } from "./weather";

/** Works out how far weathering moves the ground and posts that back, or the error. */
self.onmessage = (event: MessageEvent<WeatherJob>) => {
  try {
    const result = weathered(event.data);
    // A copy of a 32 by 32 map would be 67 MB more.
    self.postMessage({ result }, { transfer: [result.buffer] });
  } catch (err) {
    self.postMessage({
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
