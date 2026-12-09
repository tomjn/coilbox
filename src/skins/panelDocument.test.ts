import { describe, expect, it } from "vitest";
import {
  buildPanelDocument,
  PANEL_THEME_VARIABLES,
  pageFrameSrc,
  panelCsp,
  RTC_DELETE_SCRIPT,
  readPanelMessage,
  themeMessage,
} from "./panelDocument";

const ID = "s1";
const FOLDER = "coilbox://localhost/skin/s1/";

describe("buildPanelDocument", () => {
  const doc = buildPanelDocument(
    ID,
    "panels/title/index.html",
    '<!doctype html><html><head><title>t</title><script src="app.js"></script></head><body><canvas></canvas></body></html>',
  );

  it("puts the policy, the base and the deletion script first in the head", () => {
    const head = doc.slice(doc.indexOf("<head>") + "<head>".length);
    expect(
      head.startsWith('<meta http-equiv="Content-Security-Policy" content="'),
    ).toBe(true);
    const order = [
      head.indexOf("Content-Security-Policy"),
      head.indexOf("<base "),
      head.indexOf(`<script>${RTC_DELETE_SCRIPT}</script>`),
      head.indexOf("<title>"),
      head.indexOf('<script src="app.js">'),
    ];
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("points the base at the file's own folder", () => {
    expect(doc).toContain(
      '<base href="coilbox://localhost/skin/s1/panels/title/">',
    );
    const top = buildPanelDocument(ID, "index.html", "<head></head>");
    expect(top).toContain(`<base href="${FOLDER}">`);
  });

  it("allows only the skin's folder, inline scripts and styles, data and blob images and blob media", () => {
    const csp = panelCsp(FOLDER);
    expect(doc).toContain(`content="${csp}"`);
    const rules = Object.fromEntries(
      csp.split("; ").map((rule) => {
        const [name, ...values] = rule.split(" ");
        return [name, values];
      }),
    );
    expect(rules).toEqual({
      "default-src": ["'none'"],
      "script-src": ["'unsafe-inline'", FOLDER],
      "style-src": ["'unsafe-inline'", FOLDER],
      "img-src": ["data:", "blob:", FOLDER],
      "font-src": [FOLDER],
      "media-src": ["blob:", FOLDER],
      "connect-src": [FOLDER],
      "frame-src": ["'none'"],
      "worker-src": ["'none'"],
      "form-action": ["'none'"],
      "base-uri": [FOLDER],
    });
  });

  it("deletes every WebRTC constructor", () => {
    for (const name of [
      "RTCPeerConnection",
      "webkitRTCPeerConnection",
      "RTCSessionDescription",
      "RTCIceCandidate",
      "RTCDataChannel",
      "RTCRtpSender",
      "RTCRtpReceiver",
      "RTCRtpTransceiver",
      "RTCCertificate",
      "RTCDtlsTransport",
      "RTCIceTransport",
      "RTCSctpTransport",
    ])
      expect(RTC_DELETE_SCRIPT).toContain(`'${name}'`);
    const win: Record<string, unknown> = { RTCPeerConnection: 1, other: 2 };
    new Function("window", RTC_DELETE_SCRIPT)(win);
    expect(win).toEqual({ other: 2 });
  });

  it("adds to a file with no head tag after its doctype, and not inside a header", () => {
    const out = buildPanelDocument(
      ID,
      "a.html",
      "<!DOCTYPE html><header>h</header>",
    );
    expect(out.startsWith("<!DOCTYPE html><meta ")).toBe(true);
    expect(out.endsWith("</script><header>h</header>")).toBe(true);
    expect(buildPanelDocument(ID, "a.html", "<p>x</p>")).toMatch(
      /^<meta [\s\S]*<\/script><p>x<\/p>$/,
    );
  });
});

describe("pageFrameSrc", () => {
  it("is 'none' for srcdoc panels and the skin's folder for served ones", () => {
    expect(pageFrameSrc(ID, "srcdoc")).toBe("frame-src 'none'");
    expect(pageFrameSrc(ID, "page")).toBe(`frame-src ${FOLDER}`);
  });
});

describe("readPanelMessage", () => {
  it("goes to the route a navigate message names, in each spelling", () => {
    for (const route of ["battles", "@route/battles", "/battles"])
      expect(
        readPanelMessage(ID, { coilbox: 1, action: "navigate", route }),
      ).toEqual({ kind: "navigate", to: "/battles" });
    expect(
      readPanelMessage(ID, {
        coilbox: 1,
        action: "navigate",
        route: "pages/guide.md",
      }),
    ).toEqual({ kind: "navigate", to: "/pages/skin/guide" });
  });

  it("quits on a quit message", () => {
    expect(readPanelMessage(ID, { coilbox: 1, action: "quit" })).toEqual({
      kind: "quit",
    });
  });

  it("ignores an unknown action, another version and a route out of Coilbox", () => {
    for (const data of [
      { coilbox: 1, action: "openUrl", url: "https://example.com" },
      { coilbox: 2, action: "quit" },
      { action: "quit" },
      "quit",
      null,
      { coilbox: 1, action: "navigate" },
      { coilbox: 1, action: "navigate", route: "https://example.com" },
      { coilbox: 1, action: "navigate", route: "javascript:alert(1)" },
      { coilbox: 1, action: "navigate", route: "@.coilbox/secret.pdf" },
    ])
      expect(readPanelMessage(ID, data)).toBeNull();
  });
});

describe("themeMessage", () => {
  it("names the mode and each theme variable the page sets", () => {
    const values: Record<string, string> = {
      "--primary": " 22 100% 59%",
      "--background": "0 0% 4%",
    };
    expect(themeMessage("dark", (name) => values[name] ?? "")).toEqual({
      coilbox: 1,
      type: "theme",
      mode: "dark",
      colors: { "--primary": "22 100% 59%", "--background": "0 0% 4%" },
    });
    expect(PANEL_THEME_VARIABLES).toContain("--foreground");
  });
});
