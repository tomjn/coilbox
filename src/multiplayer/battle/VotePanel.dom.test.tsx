// @vitest-environment happy-dom

/**
 * The vote panel sits on one row (issue #4188), so a long question is cut off
 * with an ellipsis and carries its full text in a `title` for hover.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Vote } from "../bindings";
import { VotePanel } from "./VotePanel";

const vote: Vote = {
  subject: "kick a player with a very long name from this battle room",
  caller: "Alice",
  yes: 1,
  no: 0,
  yesNeeded: 3,
  noNeeded: 0,
  endsAt: 0,
  allowAbstain: false,
} as Vote;

afterEach(cleanup);

describe("VotePanel", () => {
  it("carries the full question and caller in a title", () => {
    render(<VotePanel vote={vote} onVote={vi.fn()} />);
    expect(screen.getByTitle(`${vote.subject} · by Alice`)).toBeTruthy();
  });

  it("still offers Yes and No", () => {
    const onVote = vi.fn();
    render(<VotePanel vote={vote} onVote={onVote} />);
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect(onVote).toHaveBeenCalledWith("yes");
  });
});

describe("VotePanel countdown (issue #6832)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
  const until = (endsAt: number) => (
    <VotePanel vote={{ ...vote, endsAt }} onVote={vi.fn()} />
  );

  it("counts from when the deadline arrives, not from when the panel opened", () => {
    const { rerender } = render(until(0));
    expect(screen.queryByText(/left$/)).toBeNull();
    wait(10_000);
    rerender(until(Date.now() + 30_000));
    expect(screen.getByText("30s left")).toBeTruthy();
    wait(1000);
    expect(screen.getByText("29s left")).toBeTruthy();
  });

  it("follows the newest deadline and does not go back to the one before", () => {
    const { rerender } = render(until(Date.now() + 30_000));
    wait(900);
    rerender(until(Date.now() + 60_000));
    expect(screen.getByText("60s left")).toBeTruthy();
    wait(5000);
    expect(screen.getByText("55s left")).toBeTruthy();
  });
});
