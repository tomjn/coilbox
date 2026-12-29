import { type WeatherJob, weather } from "./weather";

/** Works out how far weathering moves the ground and posts that back, or the error. */
self.onmessage = (event: MessageEvent<WeatherJob>) => {
  try {
    const result = weather(event.data);
    // A copy of a 32 by 32 map would be 67 MB more.
    self.postMessage({ result }, { transfer: [result.moves.buffer] });
  } catch (err) {
    self.postMessage({
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
