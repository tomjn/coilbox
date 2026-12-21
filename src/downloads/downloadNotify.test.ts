import { beforeEach, describe, expect, it, vi } from "vitest";

const { notify } = vi.hoisted(() => ({ notify: vi.fn() }));
vi.mock("../notify/notify", () => ({ notify }));

import { withDownloadNotify } from "./downloadNotify";
import { SourceWalkError } from "./sourceWalk";

describe("withDownloadNotify", () => {
  beforeEach(() => notify.mockClear());

  it("notifies success and resolves with the original value", async () => {
    const inner = vi.fn().mockResolvedValue({ ok: 1 });
    const wrapped = withDownloadNotify(inner, (a: { tag: string }) => a.tag);
    await expect(wrapped({ tag: "byar:test" })).resolves.toEqual({ ok: 1 });
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        level: "success",
        body: "byar:test",
        to: "/library/downloads",
      }),
    );
  });

  it("notifies error and re-throws on failure", async () => {
    const boom = new Error("disk full");
    const inner = vi.fn().mockRejectedValue(boom);
    const wrapped = withDownloadNotify(inner, (a: { tag: string }) => a.tag);
    await expect(wrapped({ tag: "byar:test" })).rejects.toThrow("disk full");
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        level: "error",
        body: "byar:test: disk full",
        to: "/library/downloads",
      }),
    );
  });

  it("gives the first reason and the count when several sources failed", async () => {
    const boom = new SourceWalkError("No source could provide it.", null, [
      "rapid: not found",
      "mirror: HTTP status 404",
      "torrent: no peers",
    ]);
    const wrapped = withDownloadNotify(
      vi.fn().mockRejectedValue(boom),
      (a: { tag: string }) => a.tag,
    );
    await expect(wrapped({ tag: "byar:test" })).rejects.toBe(boom);
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        body: "byar:test: rapid: not found (3 sources failed)",
      }),
    );
  });

  it("gives the reason alone when one source failed", async () => {
    const boom = new SourceWalkError("Every source failed.", null, [
      "rapid: not found",
    ]);
    const wrapped = withDownloadNotify(
      vi.fn().mockRejectedValue(boom),
      (a: { tag: string }) => a.tag,
    );
    await expect(wrapped({ tag: "byar:test" })).rejects.toBe(boom);
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ body: "byar:test: rapid: not found" }),
    );
  });

  it("describes an error that is not an Error", async () => {
    const wrapped = withDownloadNotify(
      vi.fn().mockRejectedValue("disk full"),
      (a: { tag: string }) => a.tag,
    );
    await expect(wrapped({ tag: "byar:test" })).rejects.toBe("disk full");
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ body: "byar:test: disk full" }),
    );
  });

  it("does not notify when the download was cancelled", async () => {
    const inner = vi.fn().mockRejectedValue(new Error("download cancelled"));
    const wrapped = withDownloadNotify(inner, (a: { tag: string }) => a.tag);
    await expect(wrapped({ tag: "byar:test" })).rejects.toThrow();
    expect(notify).not.toHaveBeenCalled();
  });

  it("treats a non-Error cancellation value as a cancellation", async () => {
    const inner = vi.fn().mockRejectedValue("operation cancelled");
    const wrapped = withDownloadNotify(inner, (a: { tag: string }) => a.tag);
    await expect(wrapped({ tag: "byar:test" })).rejects.toBe(
      "operation cancelled",
    );
    expect(notify).not.toHaveBeenCalled();
  });
});
