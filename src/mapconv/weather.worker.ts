import { type WeatherJob, weathered } from "./weather";

/** Works out how far weathering moves the ground and posts that back, or the error. */
self.onmessage = (event: MessageEvent<WeatherJob>) => {
  try {
    self.postMessage({ result: weathered(event.data) });
  } catch (err) {
    self.postMessage({
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
