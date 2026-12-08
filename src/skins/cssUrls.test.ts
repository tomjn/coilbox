import { describe, expect, it } from "vitest";
import { scanCss } from "./cssUrls";

describe("scanCss", () => {
  it("finds plain, quoted and spaced url()", () => {
    expect(
      scanCss(
        `a { background: url(a.png) } b { x: url( "b.png" ) url('c.png') }`,
      ).urls,
    ).toEqual(["a.png", "b.png", "c.png"]);
  });

  it("reads escapes in the function name and the address", () => {
    expect(
      scanCss(String.raw`a { background: \75rl(http://x.test/a) }`).urls,
    ).toEqual(["http://x.test/a"]);
    expect(scanCss(String.raw`a { b: U\52 L(\68 ttp://x.test) }`).urls).toEqual(
      ["http://x.test"],
    );
    expect(scanCss(String.raw`a { b: url("\68ttp://x.test") }`).urls).toEqual([
      "http://x.test",
    ]);
  });

  it("finds escaped url() in a custom property", () => {
    expect(
      scanCss(String.raw`:root { --v: \75rl(https://x.test/a) }`).urls,
    ).toEqual(["https://x.test/a"]);
  });

  it("counts @import, escaped or not", () => {
    expect(scanCss(`@import "a.css";`).imports).toBe(1);
    expect(scanCss(String.raw`@\69mport url(a.css);`).imports).toBe(1);
    expect(scanCss(`@IMPORT url(a.css);`).imports).toBe(1);
  });

  it("ignores comments and strings outside loading functions", () => {
    const found = scanCss(
      `/* url(http://x.test) @import "y" */ a::after { content: "url(http://x.test)" }`,
    );
    expect(found).toEqual({ urls: [], imports: 0, hidden: 0 });
  });

  it("reads strings in image-set, src and image as addresses", () => {
    expect(
      scanCss(
        `a { b: image-set("a.png" 1x, url(b.png) 2x); c: -webkit-image-set('d.png' 1x); e: src("e.png"); f: image("f.png") }`,
      ).urls,
    ).toEqual(["a.png", "b.png", "d.png", "e.png", "f.png"]);
  });

  it("counts var() inside a loading function, which cannot be checked", () => {
    expect(scanCss(`a { b: image-set(var(--u) 1x) }`).hidden).toBe(1);
    expect(scanCss(`a { b: src(env(x)) }`).hidden).toBe(1);
    expect(scanCss(`a { color: var(--u) }`).hidden).toBe(0);
  });

  it("drops a bad url, which loads nothing, and keeps scanning", () => {
    expect(scanCss(`a { b: url(a b) } c { d: url(c.png) }`).urls).toEqual([
      "c.png",
    ]);
  });

  it("keeps an unclosed url at the end of the text", () => {
    expect(scanCss(`a { b: url(http://x.test`).urls).toEqual(["http://x.test"]);
  });
});
