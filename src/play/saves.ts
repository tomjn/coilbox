/**
 * What the Save games page shows (issue #6378): the cards, one per match, and
 * the games they sit under.
 *
 * Pure, with no hooks and no I/O, so every rule is a plain unit test.
 * `useSaveCards` reads each content folder's saves and the records and hands
 * them to {@link buildSaveCards} and {@link groupSaves}.
 *
 * The functions take any save with the fields of the listing, and give the same
 * save back, so a card keeps everything else `content_list_saves` says about it.
 */

import type { SaveFile } from "../content/bindings";
import { sameGameFamily } from "../content/resolveContent";
import type { SaveRecord } from "./bindings";

/** What these functions read of a save. */
export type SaveListing = Pick<
  SaveFile,
  "filename" | "path" | "sizeBytes" | "modifiedMs" | "mapName" | "gameType"
>;

/** One content folder and the saves it lists. */
export interface FolderSaves<S extends SaveListing = SaveFile> {
  folder: string;
  saves: readonly S[];
}

/** One save, with the folder it was found in and its record, if it has one. */
export interface SaveEntry<S extends SaveListing = SaveFile> {
  save: S;
  folder: string;
  record?: SaveRecord;
}

/** What a card says started its match. Absent when coilbox cannot say. */
export type SaveTag =
  | "skirmish"
  | "campaign"
  | "conquest"
  | "warpath"
  | "multiplayer";

/** One match: its saves, newest first. */
export interface SaveCard<S extends SaveListing = SaveFile> {
  /** Names the card across a refresh: its match, or its file when it has none. */
  key: string;
  title: string;
  tag?: SaveTag;
  /** The newest save, which the card shows. */
  newest: SaveEntry<S>;
  /** Every save of the card, newest first. The first is {@link newest}. */
  saves: SaveEntry<S>[];
}

/** One game's cards, newest first. `game` is null for saves that name none. */
export interface SaveGroup<S extends SaveListing = SaveFile> {
  /** The game's name as its newest save gives it. */
  game: string | null;
  /** When the newest save was written, in milliseconds. */
  date: number;
  cards: SaveCard<S>[];
}

/** The tag a run kind gives. `save` and `replay` have none. */
function tagOf(record: SaveRecord | undefined): SaveTag | undefined {
  switch (record?.kind) {
    case "skirmish":
      return "skirmish";
    case "campaign":
      return "campaign";
    case "conquest":
      return "conquest";
    case "runlite":
      return "warpath";
    case "battle":
      return "multiplayer";
    default:
      return undefined;
  }
}

/** Newest first. Equal times keep a fixed order, so a card does not jump. */
function newestFirst<S extends SaveListing>(
  a: SaveEntry<S>,
  b: SaveEntry<S>,
): number {
  return (
    b.save.modifiedMs - a.save.modifiedMs ||
    a.save.path.localeCompare(b.save.path)
  );
}

/**
 * Every save from every folder, one entry for each file. A file two folders
 * list stays under the first folder that lists it.
 */
function entriesOf<S extends SaveListing>(
  folders: readonly FolderSaves<S>[],
  records: readonly SaveRecord[],
): SaveEntry<S>[] {
  const recordFor = new Map(records.map((r) => [r.path, r]));
  const seen = new Set<string>();
  const entries: SaveEntry<S>[] = [];
  for (const { folder, saves } of folders) {
    for (const save of saves) {
      if (seen.has(save.path)) continue;
      seen.add(save.path);
      // A record describes the file as it was when written. A save that has
      // changed since is not the one it describes.
      const found = recordFor.get(save.path);
      const record =
        found &&
        found.sizeBytes === save.sizeBytes &&
        found.modifiedMs === save.modifiedMs
          ? found
          : undefined;
      entries.push({ save, folder, ...(record && { record }) });
    }
  }
  return entries;
}

/** The file's name without its extension, for a save that names no map. */
export function fileTitle(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot > 0 ? filename.slice(0, dot) : filename;
}

/**
 * The cards, newest first. Saves whose records share a `matchId` are one card,
 * and a save with no record is a card of its own.
 */
export function buildSaveCards<S extends SaveListing>(
  folders: readonly FolderSaves<S>[],
  records: readonly SaveRecord[],
): SaveCard<S>[] {
  const byKey = new Map<string, SaveEntry<S>[]>();
  for (const entry of entriesOf(folders, records)) {
    const key = entry.record
      ? `match:${entry.record.matchId}`
      : `save:${entry.save.path}`;
    const found = byKey.get(key);
    if (found) found.push(entry);
    else byKey.set(key, [entry]);
  }
  const cards: SaveCard<S>[] = [];
  for (const [key, entries] of byKey) {
    const saves = entries.sort(newestFirst);
    const newest = saves[0];
    const title =
      newest.record?.title ||
      newest.save.mapName ||
      fileTitle(newest.save.filename);
    const tag = tagOf(newest.record);
    cards.push({ key, title, ...(tag && { tag }), newest, saves });
  }
  return cards.sort((a, b) => newestFirst(a.newest, b.newest));
}

/**
 * One group per game, in the order of the newest save in each, and the cards
 * with no game last. Two versions of one game share a group. Cards in a group
 * are newest first.
 */
export function groupSaves<S extends SaveListing>(
  cards: readonly SaveCard<S>[],
): SaveGroup<S>[] {
  const groups: SaveGroup<S>[] = [];
  for (const card of cards) {
    const game = card.newest.save.gameType || null;
    let group = groups.find((g) =>
      g.game === null || game === null
        ? g.game === game
        : sameGameFamily(g.game, game),
    );
    if (!group) {
      group = { game, date: card.newest.save.modifiedMs, cards: [] };
      groups.push(group);
    }
    group.date = Math.max(group.date, card.newest.save.modifiedMs);
    group.cards.push(card);
  }
  return groups
    .map((g) => ({ ...g, cards: [...g.cards].sort(cardOrder) }))
    .sort(
      (a, b) =>
        Number(a.game === null) - Number(b.game === null) ||
        b.date - a.date ||
        (a.game ?? "").localeCompare(b.game ?? ""),
    );
}

function cardOrder<S extends SaveListing>(
  a: SaveCard<S>,
  b: SaveCard<S>,
): number {
  return newestFirst(a.newest, b.newest);
}
