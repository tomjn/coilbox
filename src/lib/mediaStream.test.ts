import { afterEach, describe, expect, it } from "vitest";
import { playableMediaUrl, setMediaStreamBase } from "./mediaStream";

describe("playableMediaUrl", () => {
  afterEach(() => setMediaStreamBase(null));

  it("leaves every address alone where media plays from coilbox://", () => {
    expect(playableMediaUrl("coilbox://localhost/campaign/x/a.ogg")).toBe(
      "coilbox://localhost/campaign/x/a.ogg",
    );
  });

  it("moves a coilbox:// address onto the loopback server on Linux", () => {
    setMediaStreamBase("http://127.0.0.1:4000/abc");
    expect(
      playableMediaUrl("coilbox://localhost/campaign/x%20y/a%23b.ogg"),
    ).toBe("http://127.0.0.1:4000/abc/campaign/x%20y/a%23b.ogg");
  });

  it("leaves other addresses alone on Linux", () => {
    setMediaStreamBase("http://127.0.0.1:4000/abc");
    for (const url of [
      "blob:tauri://localhost/1",
      "data:audio/wav;base64,AA",
      "https://example.org/a.ogg",
    ]) {
      expect(playableMediaUrl(url)).toBe(url);
    }
    expect(playableMediaUrl(undefined)).toBeUndefined();
  });
});
