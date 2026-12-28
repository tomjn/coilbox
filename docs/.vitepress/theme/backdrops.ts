/**
 * Which bundled illustration sits behind which page.
 *
 * The drawings come from `src/home/bundledArt.ts`, the same registry the app
 * draws its tool cards from, imported rather than copied so the site and the
 * app cannot drift. `ArtBackdrop.vue` renders whichever one this file names.
 *
 * Keyed on a page's source path rather than its URL, so the site's `base` and
 * `cleanUrls` settings cannot change what matches.
 *
 * A page with no honest match is left out and gets no backdrop. Borrowing a
 * drawing whose subject says nothing about the page would be worse than a
 * plain background: these illustrations are meant to say what a thing is.
 */

export interface Backdrop {
  /** A key of `DRAWINGS` in `src/home/bundledArt.ts`. */
  toolId: string;
  /**
   * Crops the 320x200 canvas to the drawing's own content, dropping the empty
   * foot each one leaves for a card's label band. Left at the full 200 where a
   * drawing runs to the bottom anyway.
   */
  viewHeight?: number;
  /**
   * Scales the subject down from the card tuning it was drawn for. Lower
   * behind running text than behind the homepage hero, which has far less to
   * compete with.
   */
  strength?: number;
  /**
   * Makes the drawing's small circles twinkle. Only worth it on a drawing whose
   * small circles are stars, and only on a page a visitor is looking at rather
   * than reading, which is why the homepage is the one page that asks for it.
   */
  twinkle?: boolean;
}

/**
 * The homepage carries the art harder than a guide can afford to, but not by
 * much. These drawings scale from a 320px canvas to the full width of a
 * browser window, which turns a 4px rule into a bar twenty pixels deep, so
 * what reads as a light touch on a card reads as page furniture here.
 */
const HERO_STRENGTH = 0.5;
const PAGE_STRENGTH = 0.2;

export const BACKDROPS: Record<string, Backdrop> = {
  // A galaxy over a starfield. The most distinctive drawing in the set, and it
  // echoes the conquest map further down the same page. No crop: its stars are
  // scattered over the whole canvas, so cropping only loses some of them. It
  // also carries more strength than the others, having no heavy rule or filled
  // block in it, only small circles and thin arcs.
  "index.md": {
    toolId: "operations.list",
    strength: HERO_STRENGTH,
    twinkle: true,
  },

  "players/presets.md": { toolId: "play.skirmish", strength: PAGE_STRENGTH },
  "developers/campaigns.md": {
    toolId: "campaign.list",
    strength: PAGE_STRENGTH,
  },
  "developers/scenarios.md": {
    toolId: "scenario.builder",
    strength: PAGE_STRENGTH,
  },
  "players/conquest.md": { toolId: "operations.list", strength: PAGE_STRENGTH },
  "players/warpath.md": { toolId: "operations.list", strength: PAGE_STRENGTH },
  "developers/mission-runtime.md": {
    toolId: "scenario.builder",
    strength: PAGE_STRENGTH,
  },
  "developers/map-packs.md": {
    toolId: "library.downloads",
    strength: PAGE_STRENGTH,
  },
  "developers/branding-catalog.md": {
    toolId: "library.games",
    strength: PAGE_STRENGTH,
  },
  "developers/distributing.md": {
    toolId: "library.rapid",
    strength: PAGE_STRENGTH,
  },
  "players/portable-mode.md": {
    toolId: "library.archives",
    strength: PAGE_STRENGTH,
  },
  "staff/lobby-moderation.md": {
    toolId: "multiplayer.chat",
    strength: PAGE_STRENGTH,
  },
  "developers/distribution-profile.md": {
    toolId: "content.setupPacks",
    strength: PAGE_STRENGTH,
  },

  "developers/lego-builder.md": {
    toolId: "lego.units",
    strength: PAGE_STRENGTH,
  },
  "reference/lego-parts-pack.md": {
    toolId: "lego.parts",
    strength: PAGE_STRENGTH,
  },

  // reference/routes.md is deliberately absent. It documents the app's URL
  // table, and nothing in the registry is about that.
};

export function backdropFor(relativePath: string): Backdrop | undefined {
  return Object.hasOwn(BACKDROPS, relativePath)
    ? BACKDROPS[relativePath]
    : undefined;
}
