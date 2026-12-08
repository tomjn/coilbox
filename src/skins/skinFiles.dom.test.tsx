// @vitest-environment happy-dom

/**
 * Which folder each file a profile or a skin names is read from (issue #5794).
 * A distribution's reads go to `.coilbox/`, a skin's to its own folder, and a
 * skin cannot reach outside it.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const commands = vi.hoisted(() => ({
  calls: [] as Array<[string, unknown]>,
  answers: {} as Record<string, unknown>,
}));

vi.mock("@picoframe/plugin-sdk", () => ({
  defineCommand: (plugin: string, name: string) => async (args: unknown) => {
    commands.calls.push([`${plugin}|${name}`, args]);
    return commands.answers[name] ?? {};
  },
}));

// A widget embed pulls in most of the app, and no case here embeds one.
vi.mock("../profile/widgets", () => ({ PageWidget: () => null }));

import { loadHomeBackground, resolveHomeBackground } from "../home/background";
import { readArtMap } from "../home/profileArt";
import { MarkdownPage } from "../profile/CustomPage";
import {
  PROFILE_FILES,
  setPresentationFiles,
  skinFiles,
} from "../profile/fileSource";
import { classifyMarkdownLink } from "../profile/pageLinks";
import { loadProfilePages, type ProfilePage } from "../profile/pages";
import { resolveProfileImage } from "../profile/profile";
import { loadSkinStylesheet } from "./skinStylesheet";

const SKIN = skinFiles("s1");
const SKIN_URL = "coilbox://localhost/skin/s1";
const PORTABLE_URL = "coilbox://localhost/portable";

/** The skin's files the protocol would serve, by URL. */
let served: Record<string, string> = {};
const fetched: string[] = [];

beforeEach(() => {
  commands.calls.length = 0;
  commands.answers = {};
  fetched.length = 0;
  served = {};
  vi.stubGlobal("fetch", async (url: string) => {
    fetched.push(url);
    return url in served
      ? new Response(served[url])
      : new Response("", { status: 404 });
  });
});

afterEach(() => {
  cleanup();
  setPresentationFiles(PROFILE_FILES);
  vi.unstubAllGlobals();
});

describe("an image field: splash.image, the menu image and the logos", () => {
  it("is read from .coilbox/ by the profile plugin for a profile", async () => {
    commands.answers.profile_asset = { dataUri: "data:image/png;base64,AA==" };

    expect(await resolveProfileImage("art/logo.png")).toBe(
      "data:image/png;base64,AA==",
    );
    expect(commands.calls).toEqual([
      ["coilbox-profile|profile_asset", { path: "art/logo.png" }],
    ]);
  });

  it.each(["art/logo.png", "@skin/art/logo.png", "./art/logo.png"])(
    "is the skin's own file for %s",
    async (value) => {
      served[`${SKIN_URL}/art/logo.png`] = "png";

      expect(await resolveProfileImage(value, SKIN)).toBe(
        `${SKIN_URL}/art/logo.png`,
      );
      expect(commands.calls).toEqual([]);
    },
  );

  it("is nothing when the skin lacks the file, so a logo falls back", async () => {
    expect(await resolveProfileImage("art/gone.png", SKIN)).toBeNull();
  });

  it.each([
    "@.coilbox/art/logo.png",
    "../s2/a.png",
    "art/../../index.json",
    "/etc/hosts",
    "C:\\a.png",
    "..\\index.json",
    "https://example.org/a.png",
    "data:image/png;base64,AA==",
    "//example.org/a.png",
  ])("is refused unread in a skin for %s", async (value) => {
    expect(await resolveProfileImage(value, SKIN)).toBeNull();
    expect(fetched).toEqual([]);
    expect(commands.calls).toEqual([]);
  });
});

describe("home.background", () => {
  it("is read from .coilbox/ for a profile", async () => {
    served[`${PORTABLE_URL}/art/back.png`] = "png";
    await loadHomeBackground({ background: "@.coilbox/art/back.png" });

    expect(resolveHomeBackground("@.coilbox/art/back.png")).toEqual({
      kind: "image",
      url: `${PORTABLE_URL}/art/back.png`,
    });
    expect(fetched).toEqual([`${PORTABLE_URL}/art/back.png`]);
  });

  it.each(["art/back.png", "@skin/art/back.png"])(
    "is the skin's own file for %s",
    async (value) => {
      setPresentationFiles(SKIN);
      served[`${SKIN_URL}/art/back.png`] = "png";
      await loadHomeBackground({ background: value });

      expect(resolveHomeBackground(value)).toEqual({
        kind: "image",
        url: `${SKIN_URL}/art/back.png`,
      });
      expect(fetched).toEqual([`${SKIN_URL}/art/back.png`]);
    },
  );

  it.each(["@.coilbox/art/back.png", "../index.json"])(
    "paints the default for a skin's %s",
    (value) => {
      const issues: string[] = [];

      expect(resolveHomeBackground(value, issues, SKIN)).toEqual({
        kind: "default",
      });
      expect(issues).toHaveLength(1);
    },
  );
});

describe("card art", () => {
  it("is read from .coilbox/ for a profile", () => {
    const art = readArtMap({ warpath: "@.coilbox/art/w.png" });

    expect(art.get("warpath")).toBe(`${PORTABLE_URL}/art/w.png`);
  });

  it("is the skin's own file for a skin", () => {
    setPresentationFiles(SKIN);
    const art = readArtMap({
      warpath: "art/w.png",
      "play.replays": "@skin/art/r.png",
    });

    expect([...art.values()]).toEqual([
      `${SKIN_URL}/art/w.png`,
      `${SKIN_URL}/art/r.png`,
    ]);
  });

  it("drops a skin's reference to a folder that is not its own", () => {
    const issues: string[] = [];
    const art = readArtMap(
      { warpath: "@.coilbox/art/w.png", skirmish: "../s2/w.png" },
      issues,
      SKIN,
    );

    expect(art.size).toBe(0);
    expect(issues).toHaveLength(2);
  });
});

describe("a skin's stylesheet", () => {
  it("has its addresses pointed at the skin, from the stylesheet's folder", async () => {
    served[`${SKIN_URL}/css/skin.css`] = [
      "a { background: url(../art/a.png) }",
      'b { background: url("@skin/art/b%20c.png") }',
      "c { src: url('d.woff2') format('woff2') }",
      'd { background-image: image-set("../art/e.png" 1x) }',
      "e { fill: url(#grad) }",
    ].join("\n");

    expect(await loadSkinStylesheet("s1", "css/skin.css")).toBe(
      [
        `a { background: url("${SKIN_URL}/art/a.png") }`,
        `b { background: url("${SKIN_URL}/art/b%20c.png") }`,
        `c { src: url("${SKIN_URL}/css/d.woff2") format('woff2') }`,
        `d { background-image: image-set("${SKIN_URL}/art/e.png" 1x) }`,
        "e { fill: url(#grad) }",
      ].join("\n"),
    );
  });

  it("empties an address that is not in the skin's folder", async () => {
    served[`${SKIN_URL}/skin.css`] =
      'a { b: url(https://example.org/a.png) } c { d: url("../index.json") } e { f: \\75rl(//example.org/x) }';

    expect(await loadSkinStylesheet("s1", "skin.css")).toBe(
      'a { b: url("") } c { d: url("") } e { f: \\75rl("") }',
    );
  });

  it.each([
    '@import "https://example.org/a.css";',
    "a { b: image-set(var(--x) 1x) }",
  ])("is not used at all when it holds %s", async (css) => {
    served[`${SKIN_URL}/skin.css`] = css;

    expect(await loadSkinStylesheet("s1", "skin.css")).toBeNull();
  });

  it.each(["@.coilbox/a.css", "../a.css"])(
    "is not read from %s",
    async (css) => {
      expect(await loadSkinStylesheet("s1", css)).toBeNull();
      expect(fetched).toEqual([]);
    },
  );
});

describe("pages", () => {
  const profilePage = {
    path: "pages/about.md",
    content: "Ours\n\n@.coilbox/bits/more.md",
  };

  it("keeps a distribution's pages and their includes in .coilbox/", async () => {
    commands.answers.profile_pages = { pages: [profilePage] };
    commands.answers.profile_file = { ok: true, text: "More" };

    const pages = await loadProfilePages();

    expect(pages.map((p) => [p.route, p.body])).toEqual([
      ["pages/about", "Ours\n\nMore"],
    ]);
    expect(commands.calls).toContainEqual([
      "coilbox-profile|profile_file",
      { path: "bits/more.md" },
    ]);
  });

  it("serves a skin's pages beside them, under pages/skin/", async () => {
    setPresentationFiles(SKIN);
    commands.answers.profile_pages = {
      pages: [{ path: "pages/about.md", content: "Ours" }],
    };
    commands.answers.skin_pages = {
      pages: [
        { path: "pages/about.md", content: "Theirs\n\n@skin/bits/more.md" },
      ],
    };
    served[`${SKIN_URL}/bits/more.md`] = "More";

    const pages = await loadProfilePages();

    expect(pages.map((p) => [p.route, p.body])).toEqual([
      ["pages/about", "Ours"],
      ["pages/skin/about", "Theirs\n\nMore"],
    ]);
    expect(commands.calls).toContainEqual([
      "coilbox-skins|skin_pages",
      { id: "s1" },
    ]);
  });

  it.each(["@.coilbox/bits/more.md", "@skin/../s2/more.md"])(
    "does not follow a skin's include of %s",
    async (include) => {
      setPresentationFiles(SKIN);
      commands.answers.skin_pages = {
        pages: [{ path: "pages/about.md", content: include }],
      };

      const [page] = await loadProfilePages();

      expect(page.body).toContain("Include error");
      expect(fetched).toEqual([]);
      expect(commands.calls.map(([c]) => c)).not.toContain(
        "coilbox-profile|profile_file",
      );
    },
  );

  function renderPage(body: string, skin?: boolean, background?: string) {
    const page: ProfilePage = {
      route: "pages/skin/about",
      title: "About",
      nav: true,
      order: 0,
      body,
      background,
      source: skin ? SKIN : undefined,
    };
    return render(
      <MemoryRouter>
        <MarkdownPage page={page} />
      </MemoryRouter>,
    );
  }

  it("shows a skin page's images and background from the skin", () => {
    const { container } = renderPage(
      "![one](art/a.png) ![two](@skin/art/b.png)",
      true,
      "art/back (1).png",
    );

    expect(screen.getByAltText("one").getAttribute("src")).toBe(
      `${SKIN_URL}/art/a.png`,
    );
    expect(screen.getByAltText("two").getAttribute("src")).toBe(
      `${SKIN_URL}/art/b.png`,
    );
    expect(
      container.querySelector<HTMLElement>("[aria-hidden]")?.style
        .backgroundImage,
    ).toContain(`${SKIN_URL}/art/back%20%281%29.png`);
  });

  it("shows no image a skin page names outside the skin", () => {
    const { container } = renderPage(
      "![far](https://example.org/a.png) ![ours](@.coilbox/a.png) ![up](../a.png)",
      true,
      "https://example.org/back.png",
    );

    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[aria-hidden]")).toBeNull();
  });

  it("shows a remote link in a skin page as text", () => {
    const { container } = renderPage(
      "[the site](https://example.org) and <https://example.org/two>",
      true,
    );

    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain("the site");
    expect(container.textContent).toContain("https://example.org/two");
  });

  it("still links to a web address on a distribution's page", () => {
    const { container } = renderPage("[the site](https://example.org)");

    expect(container.querySelector("a")?.getAttribute("href")).toBe(
      "https://example.org",
    );
  });

  it.each([
    "http://example.org",
    "HTTPS://example.org",
    "//example.org/x",
    "mailto:a@example.org",
    "tel:123",
    "file:///etc/hosts",
    "@.coilbox/other.md",
    "@skin/docs/guide.html",
    "docs/guide.pdf",
  ])("leaves %s inert in a skin page", (href) => {
    expect(classifyMarkdownLink(href, undefined, SKIN)).toEqual({
      kind: "inert",
    });
  });

  it.each(["intro.md", "@skin/pages/intro.md"])(
    "sends a skin page's link to %s to the skin's page",
    (href) => {
      expect(classifyMarkdownLink(href, undefined, SKIN)).toEqual({
        kind: "route",
        to: "/pages/skin/intro",
      });
    },
  );

  it("keeps a skin page's in-app routes", () => {
    expect(classifyMarkdownLink("@route/replays", undefined, SKIN)).toEqual({
      kind: "route",
      to: "/replays",
    });
  });
});
