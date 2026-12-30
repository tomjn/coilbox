import { type DecksJob, decks } from "./decks";

/** Turns the ground into decks and posts how far it moves back, or the error. */
self.onmessage = (event: MessageEvent<DecksJob>) => {
  try {
    const result = decks(event.data);
    self.postMessage({ result }, { transfer: [result.moves.buffer] });
  } catch (err) {
    self.postMessage({
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
