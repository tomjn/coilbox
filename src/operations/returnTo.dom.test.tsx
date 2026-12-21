// @vitest-environment happy-dom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useRememberOpenedOperation, useReturningOperation } from "./returnTo";

afterEach(() => {
  cleanup();
  // Read once, so nothing is left for the next test.
  renderHook(() => useReturningOperation());
});

describe("returning to the card a map page belongs to", () => {
  it("hands the Operations page the key the map page named", () => {
    renderHook(() => useRememberOpenedOperation("warpath:r1")).unmount();
    expect(renderHook(() => useReturningOperation()).result.current).toBe(
      "warpath:r1",
    );
  });

  it("hands it over once, so a later visit opens as it would have", () => {
    renderHook(() => useRememberOpenedOperation("conquest:g1")).unmount();
    renderHook(() => useReturningOperation()).unmount();
    expect(renderHook(() => useReturningOperation()).result.current).toBeNull();
  });

  it("remembers nothing while the map page does not know its card yet", () => {
    renderHook(() => useRememberOpenedOperation(null)).unmount();
    expect(renderHook(() => useReturningOperation()).result.current).toBeNull();
  });
});
