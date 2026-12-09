// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { readSkin, type SkinReadInput, type SkinRule } from "./readSkin";

const BASE_FILES = [
  "skin.json",
  "skin.css",
  "art/logo.png",
  "art/bg.png",
  "panels/title/index.html",
  "panels/stars/index.html",
  "pages/about.md",
];

function read(
  json: Record<string, unknown> | string,
  extra: Partial<Omit<SkinReadInput, "json">> = {},
) {
  return readSkin({
    json:
      typeof json === "string"
        ? json
        : JSON.stringify({ version: 1, name: "Core Prime", ...json }),
    files: extra.files ?? BASE_FILES,
    texts: extra.texts ?? {},
  });
}

const rules = (r: ReturnType<typeof read>): SkinRule[] =>
  r.refusals.map((x) => x.rule);

describe("readSkin fields", () => {
  it("keeps version and name", () => {
    const r = read({});
    expect(r.skin).toEqual({ version: 1, name: "Core Prime" });
    expect(r.refusals).toEqual([]);
    expect(r.dropped).toEqual([]);
  });

  it("keeps description, author and licence when they are strings", () => {
    const r = read({ description: "Red", author: "someone", licence: "MIT" });
    expect(r.skin).toMatchObject({
      description: "Red",
      author: "someone",
      licence: "MIT",
    });
    const bad = read({ description: 3, author: [], licence: {} });
    expect(bad.skin).toEqual({ version: 1, name: "Core Prime" });
    expect(bad.dropped).toEqual(["description", "author", "licence"]);
  });

  it("keeps the profile's presentation fields as a profile reads them", () => {
    const fields = {
      title: "Core Prime",
      mode: "dark",
      accent: "red",
      base: "zinc",
      theme: { "--primary": "0 80% 50%" },
      background: "#200",
      onboarding: "above",
      splash: { image: "art/logo.png", background: "#000", duration: 2000 },
      sound: { tracks: [], enabled: true, volume: 30, shuffle: true },
      quit: true,
      hide: ["conquest.list"],
    };
    const r = read(fields);
    expect(r.refusals).toEqual([]);
    expect(r.skin).toMatchObject(fields);
  });

  it("keeps css as a path to a stylesheet in the package", () => {
    const r = read({ css: "skin.css" }, { texts: { "skin.css": "a{}" } });
    expect(r.skin?.css).toBe("skin.css");
    expect(r.refusals).toEqual([]);
  });

  it("drops layout.sidebarCollapsed and each logo's href", () => {
    const r = read({
      layout: {
        hideBreadcrumb: true,
        sidebarCollapsed: true,
        left: { text: "L", href: "https://x.test" },
        center: { image: "art/logo.png", href: "https://x.test" },
        right: { text: "R", href: "mailto:a@b.test" },
        menu: { label: "Menu", image: "art/logo.png" },
      },
    });
    expect(r.skin?.layout).toEqual({
      hideBreadcrumb: true,
      left: { text: "L" },
      center: { image: "art/logo.png" },
      right: { text: "R" },
      menu: { label: "Menu", image: "art/logo.png" },
    });
    expect(r.dropped).toEqual([
      "layout.sidebarCollapsed",
      "layout.left.href",
      "layout.center.href",
      "layout.right.href",
    ]);
    expect(r.refusals).toEqual([]);
  });

  it("keeps hide and drops a hideSettings entry for the skins section", () => {
    const r = read({
      hide: ["play.replays"],
      hideSettings: ["uberstress", "skins", "updates"],
    });
    expect(r.skin?.hide).toEqual(["play.replays"]);
    expect(r.skin?.hideSettings).toEqual(["uberstress", "updates"]);
    expect(r.dropped).toEqual(["hideSettings[1]"]);
  });

  it("reads welcome as a panel only", () => {
    const r = read({
      welcome: {
        panel: "panels/title/index.html",
        html: "<h1>Hi</h1>",
        css: "h1{}",
      },
    });
    expect(r.skin?.welcome).toEqual({ panel: "panels/title/index.html" });
    expect(r.dropped).toEqual(["welcome.html", "welcome.css"]);
    expect(r.refusals).toEqual([]);
  });

  it("drops a welcome with no panel", () => {
    const r = read({ welcome: { html: "<h1>Hi</h1>" } });
    expect(r.skin?.welcome).toBeUndefined();
    expect(r.dropped).toEqual(["welcome"]);
  });

  it("drops a home zone's markup and keeps a panel block with its height", () => {
    const r = read({
      home: {
        layout: "stacked",
        background: "@skin/art/bg.png",
        zones: [
          { zone: "greeting", title: "Hi", before: "<b>x</b>" },
          { html: "<p>x</p>", after: "<p>y</p>" },
          { panel: "panels/stars/index.html", height: 320 },
          { panel: "panels/stars/index.html", height: "tall" },
          { zone: "cards", art: { warpath: "@skin/art/logo.png" } },
        ],
      },
    });
    expect(r.refusals).toEqual([]);
    expect(r.skin?.home).toEqual({
      layout: "stacked",
      background: "@skin/art/bg.png",
      zones: [
        { zone: "greeting", title: "Hi" },
        {},
        { panel: "panels/stars/index.html", height: 320 },
        { panel: "panels/stars/index.html" },
        { zone: "cards", art: { warpath: "@skin/art/logo.png" } },
      ],
    });
    expect(r.dropped).toEqual([
      "home.zones[0].before",
      "home.zones[1].html",
      "home.zones[1].after",
      "home.zones[3].height",
    ]);
  });

  it("reads backdrop as a panel", () => {
    const r = read({ backdrop: { panel: "panels/stars/index.html" } });
    expect(r.skin?.backdrop).toEqual({ panel: "panels/stars/index.html" });
    expect(r.refusals).toEqual([]);
  });
});

describe("readSkin dropped keys", () => {
  it.each([
    ["lobby", { official: "recoil-official" }],
    ["hubUrl", "https://hub.example.test"],
    ["release", { repo: "a/b" }],
    ["links", [{ label: "Discord", href: "https://x.test" }]],
    ["features", { mapconv: true }],
    ["gameFilter", { regex: "BAR" }],
  ])("drops %s and names it, and the skin still installs", (key, value) => {
    const r = read({ [key]: value });
    expect(r.dropped).toEqual([key]);
    expect(r.skin).toEqual({ version: 1, name: "Core Prime" });
    expect(r.refusals).toEqual([]);
  });
});

describe("readSkin refusals in skin.json", () => {
  it("refuses skin.json that does not parse", () => {
    const r = read("{ version: 1");
    expect(r.skin).toBeNull();
    expect(rules(r)).toEqual(["json"]);
    expect(r.refusals[0].file).toBe("skin.json");
  });

  it("refuses skin.json that is not an object", () => {
    expect(rules(read("[1]"))).toEqual(["json"]);
  });

  it("refuses a version other than 1", () => {
    expect(rules(read({ version: 2 }))).toEqual(["version"]);
    expect(rules(read({ version: "1" }))).toEqual(["version"]);
    expect(rules(read(`{ "name": "x" }`))).toEqual(["version"]);
  });

  it("refuses a missing or blank name", () => {
    expect(rules(read(`{ "version": 1 }`))).toEqual(["name"]);
    expect(rules(read({ name: "  " }))).toEqual(["name"]);
    expect(read({ name: 5 }).skin).toBeNull();
  });

  it.each<[string, SkinRule]>([
    ["/etc/skin.css", "path-absolute"],
    ["C:/skin.css", "path-absolute"],
    ["file:///skin.css", "path-absolute"],
    ["../skin.css", "path-outside"],
    ["art/../../skin.css", "path-outside"],
    ["@.coilbox/skin.css", "path-outside"],
    ["missing.css", "path-missing"],
    ["data:text/css,a{}", "path-remote"],
    ["http://x.test/skin.css", "path-remote"],
    ["https://x.test/skin.css", "path-remote"],
    ["//x.test/skin.css", "path-remote"],
  ])("refuses css %s as %s", (path, rule) => {
    const r = read({ css: path });
    expect(rules(r)).toEqual([rule]);
    expect(r.refusals[0].file).toBe("skin.json");
    expect(r.refusals[0].message).toContain(JSON.stringify(path));
  });

  it.each(["skin.json", "art/logo.png"])(
    "refuses css %s, which is not a .css file",
    (path) => {
      const r = read({ css: path });
      expect(rules(r)).toEqual(["css-type"]);
      expect(r.refusals[0].file).toBe("skin.json");
      expect(r.refusals[0].message).toContain(`css is ${JSON.stringify(path)}`);
      expect(r.contains.css).toBe(false);
    },
  );

  it("accepts ./, @skin/ and .. inside the folder", () => {
    const r = read(
      {
        css: "./skin.css",
        splash: { image: "@skin/art/logo.png" },
        backdrop: { panel: "art/../panels/stars/index.html" },
      },
      { texts: { "skin.css": "" } },
    );
    expect(r.refusals).toEqual([]);
  });

  it.each([
    ["welcome", { welcome: { panel: "https://x.test/p.html" } }],
    ["backdrop", { backdrop: { panel: "/p.html" } }],
    ["home panel", { home: { zones: [{ panel: "nope.html" }] } }],
    ["home background", { home: { background: "@skin/../bg.png" } }],
    [
      "home art",
      { home: { zones: [{ zone: "cards", art: { x: "data:," } }] } },
    ],
    ["sound track", { sound: { tracks: ["https://x.test/a.ogg"] } }],
    ["splash image", { splash: { image: "http://x.test/a.png" } }],
    ["logo image", { layout: { left: { image: "https://x.test/a.png" } } }],
    ["menu image", { layout: { menu: { image: "/a.png" } } }],
  ])("checks the %s path", (_, json) => {
    const r = read(json);
    expect(r.refusals).toHaveLength(1);
    expect(r.refusals[0].file).toBe("skin.json");
  });

  it("refuses url() in a theme value or background, escaped or not", () => {
    const r = read({
      theme: { "--x": String.raw`\75rl(https://x.test/a.png)` },
      background: "url(http://x.test/b.png) #000",
      splash: { background: "url(https://x.test/c.png)" },
    });
    expect(rules(r)).toEqual(["css-url", "css-url", "css-url"]);
    expect(r.refusals.map((x) => x.message).join("\n")).toMatch(/theme\.--x/);
  });

  it("allows url() in a theme value that names a package file", () => {
    expect(read({ theme: { "--x": "url(art/bg.png)" } }).refusals).toEqual([]);
  });
});

describe("readSkin refusals in skin.css", () => {
  const withCss = (css: string, files = BASE_FILES) =>
    read({ css: "skin.css" }, { files, texts: { "skin.css": css } });

  it("refuses @import", () => {
    const r = withCss(`@import "skin.css";`);
    expect(rules(r)).toEqual(["css-import"]);
    expect(r.refusals[0].file).toBe("skin.css");
  });

  it("refuses a url() outside the package", () => {
    const r = withCss(`body { background: url(https://x.test/a.png) }`);
    expect(rules(r)).toEqual(["css-url"]);
    expect(r.refusals[0].file).toBe("skin.css");
  });

  it("refuses an escaped url(), which the raw text still shows", () => {
    const r = withCss(
      String.raw`body { background: \75rl(https://x.test/a.png) }`,
    );
    expect(rules(r)).toEqual(["css-url"]);
  });

  it("refuses a url() to a file the package lacks", () => {
    expect(rules(withCss(`a { b: url(art/none.png) }`))).toEqual(["css-url"]);
  });

  it("refuses an address hidden behind var() in image-set", () => {
    expect(
      rules(
        withCss(`:root{--u:"https://x.test"} a { b: image-set(var(--u) 1x) }`),
      ),
    ).toEqual(["css-url"]);
  });

  it("accepts package files, queries, fragments and same-document refs", () => {
    const r = withCss(
      `a { b: url(art/bg.png?v=2); c: url("art/logo.png#x"); filter: url(#f) }
       @font-face { font-family: x; src: url(art/bg.png) }`,
    );
    expect(r.refusals).toEqual([]);
  });

  it("resolves a url() from the stylesheet's own folder", () => {
    const files = ["skin.json", "styles/skin.css", "art/bg.png"];
    const r = readSkin({
      json: JSON.stringify({ version: 1, name: "x", css: "styles/skin.css" }),
      files,
      texts: { "styles/skin.css": "a { b: url(../art/bg.png) }" },
    });
    expect(r.refusals).toEqual([]);
  });

  it("throws when the caller passes no text for the stylesheet", () => {
    expect(() => read({ css: "skin.css" })).toThrow(/skin\.css/);
  });
});

describe("readSkin refusals in Markdown pages", () => {
  const withPage = (md: string) =>
    read({}, { texts: { "pages/about.md": md } });

  it("refuses an image outside the package", () => {
    const r = withPage("# About\n\n![logo](https://x.test/logo.png)\n");
    expect(rules(r)).toEqual(["markdown-image"]);
    expect(r.refusals[0].file).toBe("pages/about.md");
  });

  it("refuses a reference-style image outside the package", () => {
    const r = withPage("![logo][l]\n\n[l]: data:image/png;base64,AAAA\n");
    expect(rules(r)).toEqual(["markdown-image"]);
  });

  it("refuses an image the package lacks", () => {
    expect(rules(withPage("![x](art/none.png)"))).toEqual(["markdown-image"]);
  });

  it("refuses a front matter background outside the package", () => {
    const r = withPage("---\nbackground: https://x.test/bg.png\n---\n# Hi\n");
    expect(rules(r)).toEqual(["markdown-image"]);
  });

  it("accepts package images and leaves links alone", () => {
    const r = withPage(
      "![a](art/logo.png) ![b](@skin/art/bg.png)\n\n[site](https://x.test)\n",
    );
    expect(r.refusals).toEqual([]);
  });
});

describe("readSkin contents", () => {
  it("reports nothing for a bare skin", () => {
    expect(read({}).contains).toEqual({
      css: false,
      panel: false,
      sound: false,
    });
  });

  it("reports a css file", () => {
    const r = read({ css: "skin.css" }, { texts: { "skin.css": "" } });
    expect(r.contains.css).toBe(true);
  });

  it.each([
    ["welcome", { welcome: { panel: "panels/title/index.html" } }],
    ["backdrop", { backdrop: { panel: "panels/stars/index.html" } }],
    ["home block", { home: { zones: [{ panel: "panels/stars/index.html" }] } }],
  ])("reports a panel from %s", (_, json) => {
    expect(read(json).contains.panel).toBe(true);
  });

  it.each([
    ["nope.html", "path-missing"],
    ["../out.html", "path-outside"],
    ["https://x.test/p.html", "path-remote"],
    ["/p.html", "path-absolute"],
  ])("refuses a page's panel line naming %s", (path, rule) => {
    const r = read({}, { texts: { "pages/about.md": `@panel/${path} 320\n` } });
    expect(r.contains.panel).toBe(true);
    expect(r.refusals).toEqual([
      expect.objectContaining({ file: "pages/about.md", rule }),
    ]);
  });

  it("reports a panel embedded in a page", () => {
    const r = read(
      {},
      {
        texts: {
          "pages/about.md": "# About\n\n@panel/panels/stars/index.html 320\n",
        },
      },
    );
    expect(r.contains.panel).toBe(true);
  });

  it("reports sound from sound.tracks", () => {
    const r = read(
      { sound: { tracks: ["sounds/theme.ogg"] } },
      { files: [...BASE_FILES, "sounds/theme.ogg"] },
    );
    expect(r.contains.sound).toBe(true);
  });

  it.each(["sounds/click.mp3", "art/intro.webm"])(
    "reports sound from a media file %s",
    (file) => {
      expect(read({}, { files: [...BASE_FILES, file] }).contains.sound).toBe(
        true,
      );
    },
  );
});
