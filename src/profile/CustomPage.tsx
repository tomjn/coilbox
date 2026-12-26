import { Trans } from "@lingui/react/macro";
import { cn } from "@picoframe/frame";
import type { FramePlugin, FrameRoute } from "@picoframe/plugin-sdk";
import { openUrl } from "@tauri-apps/plugin-opener";
import { createContext, type ReactNode, useContext } from "react";
import Markdown, { type Components } from "react-markdown";
import { useNavigate } from "react-router";
import {
  assetUrl,
  isLocalRef,
  markdownFilePath,
  mediaKind,
} from "../lib/assetUrl";
import { createHeadingScope, scrollToAnchor } from "../lib/markdownAnchors";
import { GFM_PLUGINS, GFM_PROSE_CLASSES, gfmPlugins } from "../lib/markdownGfm";
import { playableMediaUrl } from "../lib/mediaStream";
import SkinPanel from "../skins/SkinPanel";
import { fileOfUrl } from "../skins/skinPath";
import {
  type FileSource,
  filePath,
  fileUrl,
  PROFILE_FILES,
} from "./fileSource";
import { openBundledFile } from "./openBundledFile";
import { classifyMarkdownLink } from "./pageLinks";
import { buildPageNav, getProfilePages, type ProfilePage } from "./pages";
import { type PageSegment, splitWidgets } from "./pageWidgets";
import { PageWidget } from "./widgets";

/**
 * Renders a custom distribution page (issue #255) as Markdown, with an optional
 * background image. The content is bundler-authored and therefore trusted — but
 * `react-markdown` is safe-by-default (no raw HTML), which is plenty here, so we don't
 * pull in `rehype-raw`. Relative media/background refs are `.coilbox`-relative (the
 * same convention as the splash/logo/welcome assets) and load through the `coilbox://`
 * protocol; `data:`/`http(s):` refs are used verbatim.
 *
 * A skin's pages come from a stranger. Their media load from the skin's folder and
 * nowhere else, and their links stay inside Coilbox (see `./pageLinks`).
 */

/** Whose folder the page being drawn takes its files from. */
const PageFiles = createContext<FileSource>(PROFILE_FILES);

/** Resolve a page asset ref to a URL, mapping `.coilbox`-relative refs to the protocol. */
function resolveSrc(src: unknown, source: FileSource): string | undefined {
  if (typeof src !== "string" || !src) return undefined;
  if (source.kind === "skin") {
    // Decoded as the install check decodes it, so this names the file it saw.
    const path = filePath(source, fileOfUrl(src.trim()));
    return path === null ? undefined : fileUrl(source, path);
  }
  return isLocalRef(src) ? assetUrl(src) : src;
}

/**
 * Renders a markdown link with the page-link scheme applied (issue #274): external URLs
 * open in the system browser (never navigating the webview away from the app), `.md` /
 * `@route/` / app-absolute links navigate in-app via the router, a `@.coilbox` asset is
 * handed to the OS (see {@link openBundledFile}), a `#` link scrolls the page (see
 * {@link scrollToAnchor}), and a `@widget/`/malformed ref renders inert (plain text) so a
 * bad link can't break the page.
 */
function MarkdownLink({
  href,
  title,
  id,
  children,
}: {
  href?: string;
  title?: string;
  /**
   * The `id` on a GFM footnote reference, which is what the `↩` beside the note
   * links back to. Dropping it would leave that link pointing at nothing.
   */
  id?: string;
  children?: ReactNode;
}) {
  const navigate = useNavigate();
  const source = useContext(PageFiles);
  const target = classifyMarkdownLink(href, markdownFilePath, source);
  if (target.kind === "inert") {
    return <span title={href}>{children}</span>;
  }
  if (target.kind === "anchor") {
    return (
      <a
        href={target.href}
        title={title}
        id={id}
        onClick={(e) => {
          // A contents list at the top of a long page, or a GFM footnote, means
          // "move down this page". Coilbox reads the hash as its route, so
          // letting the webview follow this would move the app instead, and the
          // reader would end up somewhere they never asked for (issue #1805).
          e.preventDefault();
          scrollToAnchor(target.href, e.currentTarget, "profile");
        }}
      >
        {children}
      </a>
    );
  }
  if (target.kind === "asset") {
    return (
      <a
        href={target.url}
        title={title}
        onClick={(e) => {
          // Never let the webview follow this one. A `coilbox://` URL is a file,
          // so following it draws the file over the whole app with no back button
          // and no address bar, and only a restart brings Coilbox back (issue
          // #1783). The same stranding was fixed for distribution markup in #1062
          // and #1777.
          e.preventDefault();
          openBundledFile(target.path);
        }}
      >
        {children}
      </a>
    );
  }
  return (
    <a
      href={target.kind === "external" ? target.url : target.to}
      title={title}
      onClick={(e) => {
        e.preventDefault();
        if (target.kind === "external") {
          openUrl(target.url).catch((err) =>
            console.warn("profile: could not open link", err),
          );
        } else {
          navigate(target.to);
        }
      }}
    >
      {children}
    </a>
  );
}

/** One picture, clip or sound on a page. */
function MarkdownMedia({
  src,
  alt,
  title,
}: {
  src?: unknown;
  alt?: string;
  title?: string;
}) {
  const source = useContext(PageFiles);
  // Decoded here rather than in `resolveSrc`, which also takes the background
  // name from front matter, and nothing has encoded that one. A skin's name is
  // decoded there either way.
  const url = resolveSrc(
    source.kind === "profile" && typeof src === "string" && isLocalRef(src)
      ? markdownFilePath(src)
      : src,
    source,
  );
  if (!url) return null;
  const kind = mediaKind(url);
  if (kind === "audio") {
    return (
      // biome-ignore lint/a11y/useMediaCaption: bundler-supplied page audio has no caption track
      <audio controls src={playableMediaUrl(url)} className="my-3 w-full" />
    );
  }
  if (kind === "video") {
    return (
      // biome-ignore lint/a11y/useMediaCaption: bundler-supplied page video has no caption track
      <video
        controls
        src={playableMediaUrl(url)}
        className="my-3 w-full rounded-md"
        title={title}
      />
    );
  }
  return (
    <img
      src={url}
      alt={alt ?? ""}
      title={title}
      className="my-3 max-w-full rounded-md"
    />
  );
}

const MEDIA_COMPONENTS: Components = {
  a: MarkdownLink,
  img: MarkdownMedia,
};

/** Themed typography for a run of markdown prose. */
const PROSE_CLASSES = cn(
  "text-sm leading-relaxed text-foreground/90",
  "[&_a]:text-primary [&_a]:underline",
  "[&_code]:font-mono [&_code]:text-xs",
  "[&_h1]:mb-3 [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:tracking-tight",
  "[&_h2]:mt-6 [&_h2]:mb-2 [&_h2]:text-lg [&_h2]:font-semibold",
  "[&_h3]:mt-4 [&_h3]:mb-1 [&_h3]:font-semibold",
  "[&_li]:ml-4 [&_li]:list-disc [&_p]:my-2 [&_ul]:my-2 [&_ol]:my-2",
  "[&_ol_li]:list-decimal",
  GFM_PROSE_CLASSES,
);

/**
 * Markdown page body with themed typography, inline media, and embedded `@widget/...`
 * tokens (issue #274). The body is split into prose/widget segments: prose runs through
 * react-markdown with the {@link PROSE_CLASSES} typography, widgets render bare (their
 * own components own their styling) between the prose. The no-widget case renders exactly
 * as before — a single prose block.
 */
function PageProse({ segments }: { segments: PageSegment[] }) {
  if (segments.length === 1 && segments[0].kind === "text") {
    return (
      <div className={PROSE_CLASSES}>
        <Markdown components={MEDIA_COMPONENTS} remarkPlugins={GFM_PLUGINS}>
          {segments[0].text}
        </Markdown>
      </div>
    );
  }
  // Heading ids belong to the page rather than to a segment, so the second
  // `## Setup` is `#setup-1` wherever the widgets fall (issue #1808). The scope
  // is built here, per render of this page, because that is the smallest thing
  // that holds all of one page's renders and none of another page's.
  const headings = createHeadingScope();
  return (
    <div className="space-y-4">
      {segments.map((seg, i) =>
        seg.kind === "panel" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: segments derive from a static body and never reorder
          <PagePanel key={i} path={seg.path} height={seg.height} />
        ) : seg.kind === "text" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: segments derive from a static body and never reorder
          <div key={i} className={PROSE_CLASSES}>
            <Markdown
              components={MEDIA_COMPONENTS}
              remarkPlugins={gfmPlugins(headings.pass())}
            >
              {seg.text}
            </Markdown>
          </div>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: segments derive from a static body and never reorder
          <PageWidget key={i} name={seg.name} arg={seg.arg} />
        ),
      )}
    </div>
  );
}

/**
 * One `@panel/` line of a skin's page (issue #5799). A line with no `height` is
 * only drawn when it is the whole page, as `whole` says.
 */
function PagePanel({
  path,
  height,
  whole,
}: {
  path: string;
  height?: number;
  whole?: boolean;
}) {
  if (!whole && height === undefined) {
    const line = `@panel/${path}`;
    return (
      <p role="alert" className="text-sm text-destructive">
        <Trans>
          The panel line <code>{line}</code> needs a height, such as{" "}
          <code>{line} 320</code>, because this page has other content.
        </Trans>
      </p>
    );
  }
  return (
    <SkinPanel
      path={path}
      className={whole ? "h-full w-full" : "w-full"}
      style={whole ? undefined : { height }}
    />
  );
}

/**
 * One custom page: an optional full-bleed background behind a centered prose
 * column, or a skin's panel across the whole page when that is all it holds.
 */
export function MarkdownPage({ page }: { page: ProfilePage }) {
  const source = page.source ?? PROFILE_FILES;
  const bg = resolveSrc(page.background, source);
  const segments = splitWidgets(page.body, source.kind === "skin");
  const content = segments.filter(
    (s) => s.kind !== "text" || s.text.trim() !== "",
  );
  if (content.length === 1 && content[0].kind === "panel")
    return (
      <div className="h-full min-h-0">
        <PagePanel path={content[0].path} whole />
      </div>
    );
  return (
    <div className="relative min-h-full">
      {bg && (
        <div
          className="pointer-events-none absolute inset-0 bg-cover bg-center bg-no-repeat"
          style={{ backgroundImage: `url(${bg})` }}
          aria-hidden
        />
      )}
      <article
        className={cn(
          "relative mx-auto my-8 max-w-3xl rounded-lg px-6 py-8",
          // A translucent scrim keeps the prose readable over any background image.
          bg && "bg-background/80 shadow-sm backdrop-blur-sm",
        )}
      >
        <PageFiles value={source}>
          <PageProse segments={segments} />
        </PageFiles>
      </article>
    </div>
  );
}

/**
 * Build a frame route per page, and one for a page's file name address where it has
 * both. Those come last, so a page's own address always wins. Each route's `lazy` resolves immediately to a
 * component bound (via closure) to its already-loaded page — there's nothing to fetch
 * on navigation, but the frame's API is lazy, so we hand back a resolved promise.
 */
export function buildPageRoutes(pages: ProfilePage[]): FrameRoute[] {
  const routeTo = (path: string, page: ProfilePage): FrameRoute => ({
    path,
    crumb: page.title,
    lazy: async () => ({ default: () => <MarkdownPage page={page} /> }),
  });
  return [
    ...pages.map((page) => routeTo(page.route, page)),
    ...pages.flatMap((page) =>
      page.fileRoute === undefined ? [] : [routeTo(page.fileRoute, page)],
    ),
  ];
}

/**
 * Inject the profile's custom pages into the `profile` plugin as routes + sidebar nav.
 * Called from `main.tsx` after `loadProfilePages()` resolves (the plugin list is built
 * before the pages load). Mirrors `applyProfileLinks`. No-op — returns the same array —
 * when there are no pages, so vanilla Coilbox is untouched.
 */
export function applyProfilePages(plugins: FramePlugin[]): FramePlugin[] {
  const pages = getProfilePages();
  if (pages.length === 0) return plugins;
  const routes = buildPageRoutes(pages);
  const nav = buildPageNav(pages);
  return plugins.map((p) =>
    p.id === "profile"
      ? {
          ...p,
          routes: [...p.routes, ...routes],
          nav: [...(p.nav ?? []), ...nav],
        }
      : p,
  );
}
