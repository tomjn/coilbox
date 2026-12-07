// @vitest-environment happy-dom
/**
 * The rail's "View as" choice (#5748): offered for a track that says which
 * sides saw each unit, and not for one that does not.
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import fixture from "../../fixtures/replay-track-window.json";
import { fixtureHeader, testTrack } from "../../replayMapView/testTrack";
import { createReplayTrackHandle } from "../../replayTrack/handle";
import { decodeWindowPayload } from "../../replayTrack/trackWindow";
import { resetViewAsForTests } from "../../unitMapViewAs";
import { ViewAsChoice } from "./ReplayViewAs";

afterEach(() => {
  cleanup();
  resetViewAsForTests();
});

describe("ViewAsChoice", () => {
  it("offers everyone and each side once a window with sight arrives", async () => {
    const track = testTrack();
    render(<ViewAsChoice handle={track.handle} />);
    expect(screen.queryByText("View as")).toBeNull();
    await act(() => track.seek(45));
    expect(screen.getByText("View as")).toBeTruthy();
    expect(screen.getByRole("combobox").textContent).toContain("Everyone");
  });

  it("is not shown for a track with no sight columns", async () => {
    // Window 1 as recorder version 5 wrote it, which has no sight.
    const b = Buffer.from(fixture.recorder5.payload, "base64");
    const window = decodeWindowPayload(
      b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength),
      fixture.rotationBits,
    );
    expect(window.sightAlly.length).toBe(0);
    const { handle } = createReplayTrackHandle(fixtureHeader, () =>
      Promise.resolve(window),
    );
    render(<ViewAsChoice handle={handle} />);
    await act(async () => {
      handle.follow(75, 1);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(handle.isReady(75)).toBe(true);
    expect(screen.queryByText("View as")).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});
