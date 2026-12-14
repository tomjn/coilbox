import { beforeEach, describe, expect, it } from "vitest";
import {
  chargeSend,
  FLOOD_WINDOW_BYTES,
  FLOOD_WINDOW_MS,
  resetSendBudget,
  wireBytes,
} from "./sendBudget";

const KEY = "alice@lobby.example:8200";

/** A line whose charge is exactly `bytes`. */
function lineCosting(bytes: number): string {
  return "x".repeat(bytes - wireBytes(""));
}

describe("chargeSend", () => {
  beforeEach(resetSendBudget);

  it("lets ordinary chat through", () => {
    for (let i = 0; i < 20; i++) {
      expect(chargeSend(KEY, ["hello there"], i * 500)).toBeNull();
    }
  });

  it("charges emoji at their UTF-8 size", () => {
    expect(wireBytes("😀") - wireBytes("")).toBe(4);
  });

  it("refuses a draft that would take the window over the server's limit", () => {
    const half = lineCosting(FLOOD_WINDOW_BYTES / 2);
    expect(chargeSend(KEY, [half], 0)).toBeNull();
    expect(chargeSend(KEY, [half], 1000)).toBeNull();
    expect(chargeSend(KEY, ["one more"], 2000)).toMatch(/wait 8 seconds/);
  });

  it("does not charge a refused draft", () => {
    const most = lineCosting(FLOOD_WINDOW_BYTES - 100);
    expect(chargeSend(KEY, [most], 0)).toBeNull();
    expect(chargeSend(KEY, [lineCosting(200)], 1)).not.toBeNull();
    expect(chargeSend(KEY, [lineCosting(100)], 2)).toBeNull();
  });

  it("allows sending again once the earlier sends leave the window", () => {
    const all = lineCosting(FLOOD_WINDOW_BYTES);
    expect(chargeSend(KEY, [all], 0)).toBeNull();
    expect(chargeSend(KEY, ["hi"], FLOOD_WINDOW_MS - 1)).not.toBeNull();
    expect(chargeSend(KEY, ["hi"], FLOOD_WINDOW_MS)).toBeNull();
  });

  it("refuses a single draft bigger than the whole window as too long", () => {
    const tooBig = [
      lineCosting(FLOOD_WINDOW_BYTES / 2 + 1),
      lineCosting(FLOOD_WINDOW_BYTES / 2),
    ];
    expect(chargeSend(KEY, tooBig, 0)).toMatch(/too long/);
  });

  it("keeps each connection's allowance separate", () => {
    expect(chargeSend(KEY, [lineCosting(FLOOD_WINDOW_BYTES)], 0)).toBeNull();
    expect(chargeSend("bob@other.example:8200", ["hi"], 0)).toBeNull();
  });
});
