import { useSyncExternalStore } from "react";
import type { SaveState } from "@/components/SaveStatus";
import { describeError } from "@/i18n/uiError";
import { onBeforeExit } from "@/lib/beforeExit";
import { createDocumentSaver, type DocumentSaver } from "@/lib/documentSaver";
import { campaignDelete, campaignSave } from "./bindings";
import { getCachedCampaign, refreshCampaigns } from "./campaigns";
import {
  campaignMediaFiles,
  deleteDroppedMedia,
  deleteUnnamedMedia,
  missionMedia,
} from "./media";
import type { Campaign, CampaignMission, CastMember } from "./model";

/**
 * The one owner of each campaign's document while it is being changed (issue
 * #7027).
 *
 * The campaign page, the mission drawer and a running import all change the
 * same campaign, and each can outlive the others. So none of them keeps a
 * document to write. They hand over a change, which is made to the newest
 * document here, and that document is what they show. A page that opens while
 * the last page's write is still running therefore starts from that write.
 *
 * A write that fails leaves the change in the document, marked as not saved,
 * and the next write carries it. `createDocumentStore` puts back what is on
 * disk instead, which here would throw away what the author typed.
 */

/** A change, made to the campaign as it is when the change arrives. */
export type Change = (campaign: Campaign) => Campaign;

/** What an import puts into one mission, and the speakers it adds. */
export interface MissionImport {
  id: string;
  change: Partial<CampaignMission>;
  added: CastMember[];
}

/** A campaign as a page shows it. Replaced, never changed in place. */
export interface CampaignView {
  campaign: Campaign;
  save: SaveState;
  /** Why the last write failed, until one lands. */
  error: string | null;
}

interface Entry {
  id: string;
  view: CampaignView;
  /** The document last known to be on disk. */
  disk: Campaign;
  /** The document last handed to the saver. It is `disk` once it has landed. */
  asked: Campaign;
  saver: DocumentSaver<Campaign>;
  /** Whether every write asked for has finished. */
  quiet: boolean;
  /** Whether the campaign list has been read since the last write landed. */
  listed: boolean;
  /** Text typed in a box that has not been left yet. */
  typed: boolean;
  pause: ReturnType<typeof setTimeout> | undefined;
  /** Files a change stopped naming, which are deleted once that is safe. */
  dropped: Set<string>;
  /** How many pages have the campaign open. */
  pages: number;
  /** Set while the campaign is being deleted, and after. Nothing is written. */
  removed: boolean;
  releaseExit: (() => void) | undefined;
}

/** The files an open drawer can put back, and how to reach that drawer. */
interface Hold {
  files: Set<string>;
  missionId: string;
  take?: (change: Partial<CampaignMission>, added: CastMember[]) => void;
}

/** How long a picked colour waits for the next one before it is written, the
 *  pause the map editor saves after and the battle room sends a colour after. */
const COLOUR_PAUSE_MS = 400;

const entries = new Map<string, Entry>();
const holds = new Map<string, Set<Hold>>();
/** Reads of a campaign nobody had open, shared by the changes waiting on each. */
const loads = new Map<string, Promise<Campaign | undefined>>();
const removals = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();

function show(entry: Entry, next: Partial<CampaignView>): void {
  entry.view = { ...entry.view, ...next };
  for (const listener of listeners) listener();
}

function add(id: string, stored: Campaign): Entry {
  const entry: Entry = {
    id,
    view: { campaign: stored, save: { kind: "idle" }, error: null },
    disk: stored,
    asked: stored,
    saver: createDocumentSaver<Campaign>({
      write: async (document) => {
        if (entry.removed) return document;
        await campaignSave({ id, json: JSON.stringify(document) });
        entry.disk = document;
        entry.listed = false;
        return document;
      },
      onWritten: () => landed(entry),
      onError: (e) =>
        show(entry, { save: { kind: "failed" }, error: describeError(e) }),
    }),
    quiet: true,
    listed: true,
    typed: false,
    pause: undefined,
    dropped: new Set(),
    pages: 0,
    removed: false,
    releaseExit: undefined,
  };
  entries.set(id, entry);
  return entry;
}

/** The newest document has reached the disk. */
async function landed(entry: Entry): Promise<void> {
  if (entry.removed) return;
  const waiting = entry.typed || entry.pause !== undefined;
  show(entry, {
    save: waiting ? { kind: "unsaved" } : { kind: "saved", at: new Date() },
    error: null,
  });
  await deleteDropped(entry);
  await relist(entry);
}

/** Read the campaign list again, which keeps the sidebar and the other pages in
 *  step. A read that fails says nothing about the write, so it is not reported
 *  as a failed save. */
async function relist(entry: Entry): Promise<void> {
  const { disk } = entry;
  try {
    await refreshCampaigns();
    if (entry.disk === disk) entry.listed = true;
  } catch (e) {
    console.error("campaign list refresh failed", e);
  }
}

/**
 * Delete the files that were dropped, once the newest document is the one on
 * disk. A file that the document names again, or that an open drawer can still
 * put back, stays. Checked again for each file, because a change can arrive
 * while the one before it is being deleted.
 */
async function deleteDropped(entry: Entry): Promise<void> {
  for (const file of [...entry.dropped]) {
    if (entry.removed || entry.asked !== entry.disk) return;
    const held = [...(holds.get(entry.id) ?? [])].some((h) =>
      h.files.has(file),
    );
    if (held || campaignMediaFiles(entry.view.campaign).has(file)) continue;
    entry.dropped.delete(file);
    await deleteUnnamedMedia(entry.id, [file], entry.disk);
  }
}

/** Write the newest document, whatever is waiting. */
function write(entry: Entry): void {
  if (entry.removed) return;
  clearTimeout(entry.pause);
  entry.pause = undefined;
  const document = {
    ...entry.view.campaign,
    updatedAt: new Date().toISOString(),
  };
  entry.asked = document;
  entry.quiet = false;
  show(entry, { campaign: document, save: { kind: "saving" } });
  entry.saver.save(document);
  holdExit(entry);
  const writes = entry.saver.settled();
  void writes.then(() => {
    if (writes !== entry.saver.settled()) return;
    entry.quiet = true;
    holdExit(entry);
    letGo(entry);
  });
}

/** Write what has not been asked for yet, and what the last write failed to
 *  store. Resolves once every write has finished. */
function flush(entry: Entry): Promise<void> {
  const failed = entry.quiet && entry.asked !== entry.disk;
  if (failed || entry.view.campaign !== entry.asked) {
    entry.typed = false;
    write(entry);
  }
  return entry.saver.settled();
}

/** Keep the window open while there is something to write, so that quitting or
 *  reloading writes it. */
function holdExit(entry: Entry): void {
  const waiting =
    !entry.removed && (!entry.quiet || entry.view.campaign !== entry.disk);
  if (waiting) {
    entry.releaseExit ??= onBeforeExit(() => flush(entry));
    return;
  }
  entry.releaseExit?.();
  entry.releaseExit = undefined;
}

/** Forget a campaign that nobody has open, once it is on disk and in the
 *  campaign list, which is where the next page starts from. */
function letGo(entry: Entry): void {
  const { id } = entry;
  if (entries.get(id) !== entry) return;
  if (entry.pages > 0 || holds.has(id) || loads.has(id)) return;
  if (!entry.quiet || !entry.listed) return;
  if (entry.view.campaign !== entry.disk) return;
  entries.delete(id);
}

function apply(entry: Entry, change: Change): void {
  const before = entry.view.campaign;
  const campaign = change(before);
  const kept = campaignMediaFiles(campaign);
  for (const file of campaignMediaFiles(before)) {
    if (!kept.has(file)) entry.dropped.add(file);
  }
  show(entry, { campaign });
}

/**
 * Keep a campaign here while a page has it open, until the returned function is
 * called. `stored` is the campaign as the page's list has it, which is needed
 * only when it is not here already. Closing writes whatever is waiting, and
 * tries a failed write once more.
 */
export function openCampaign(id: string, stored?: Campaign): () => void {
  let entry = entries.get(id);
  if (!entry) {
    if (!stored) return () => {};
    // The list as it is now, which may be newer than the page's last render.
    const cached = getCachedCampaign(id);
    entry = add(id, cached?.source === "local" ? cached.campaign : stored);
  }
  const opened = entry;
  const unsaved = !opened.quiet || opened.view.campaign !== opened.disk;
  opened.pages += 1;
  show(opened, unsaved ? {} : { save: { kind: "idle" }, error: null });
  let closed = false;
  return () => {
    if (closed) return;
    closed = true;
    opened.pages -= 1;
    if (opened.pages > 0) return;
    void flush(opened);
    if (opened.quiet && !opened.listed) {
      void relist(opened).then(() => letGo(opened));
    }
    letGo(opened);
  };
}

/** The campaign as it is now, or undefined when nobody has it open. */
export function useCampaignDocument(
  id: string | undefined,
): CampaignView | undefined {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    () => (id === undefined ? undefined : entries.get(id)?.view),
  );
}

/** The campaign as it is on disk, read once for all who wait on it. */
function load(id: string): Promise<Campaign | undefined> {
  const running = loads.get(id);
  if (running) return running;
  const reading = refreshCampaigns()
    .then(
      (list) =>
        list.find((l) => l.source === "local" && l.campaign.id === id)
          ?.campaign,
    )
    .finally(() => loads.delete(id));
  loads.set(id, reading);
  return reading;
}

/**
 * Change a campaign and write it, whether or not a page has it open. Resolves
 * once the writes asked for so far have finished. A failure is not thrown: it
 * is in the campaign's view, and {@link saveFailure} gives it.
 *
 * `base` is the campaign as the caller last had it, which says what file the
 * change brings when the campaign has been deleted since. With `mission`, a
 * drawer that has the mission open takes the change (issue #7018).
 */
export async function changeCampaign(
  id: string,
  change: Change,
  { base, mission }: { base?: Campaign; mission?: MissionImport } = {},
): Promise<void> {
  if (mission) {
    const drawer = [...(holds.get(id) ?? [])]
      .reverse()
      .find((h) => h.take && h.missionId === mission.id);
    if (drawer?.take) {
      drawer.take(mission.change, mission.added);
      return;
    }
  }
  while (removals.has(id)) await removals.get(id)?.catch(() => {});
  let entry = entries.get(id);
  if (!entry) {
    let stored: Campaign | undefined;
    try {
      stored = await load(id);
    } catch (e) {
      // There is no page left to show this on. The files stay on disk.
      console.error("could not store a change to a closed campaign", id, e);
      return;
    }
    if (removals.has(id)) return changeCampaign(id, change, { base, mission });
    // Somebody else may have opened or changed it during the read.
    entry = entries.get(id) ?? (stored && add(id, stored));
  }
  if (!entry) {
    // Deleted since, so nothing will name the file this brings.
    if (base) await deleteDroppedMedia(id, change(base), base);
    return;
  }
  apply(entry, change);
  entry.typed = false;
  write(entry);
  await entry.saver.settled();
}

/** Change an open campaign as text is typed, without writing it yet. */
export function typeInCampaign(id: string, change: Change): void {
  const entry = entries.get(id);
  if (!entry) return;
  entry.typed = true;
  apply(entry, change);
  show(entry, { save: { kind: "unsaved" } });
  holdExit(entry);
}

/** Write when a text box is left, but only if something was typed or the last
 *  write failed. A box clicked into and out of again would otherwise stamp a
 *  new `updatedAt`, and an imported campaign would then read as changed by its
 *  player (issue #6216). */
export function leaveTextBox(id: string): void {
  const entry = entries.get(id);
  if (entry && (entry.typed || entry.view.save.kind === "failed")) {
    entry.typed = false;
    write(entry);
  }
}

/** Change an open campaign now and write it after a pause, for a control that
 *  reports every step of a drag, which the native colour picker does. */
export function changeCampaignSoon(id: string, change: Change): void {
  const entry = entries.get(id);
  if (!entry) return;
  apply(entry, change);
  show(entry, { save: { kind: "unsaved" } });
  clearTimeout(entry.pause);
  // Text typed meanwhile goes with it, but its box is still to be left.
  entry.pause = setTimeout(() => write(entry), COLOUR_PAUSE_MS);
  holdExit(entry);
}

/** Try a failed write again, with everything changed since. */
export function retryCampaign(id: string): void {
  const entry = entries.get(id);
  if (!entry) return;
  entry.typed = false;
  write(entry);
}

/** Write whatever is waiting, and say whether the disk now has all of it. A
 *  write that had failed before this is not tried again. */
export async function saveCampaign(id: string): Promise<boolean> {
  const entry = entries.get(id);
  if (!entry) return true;
  if (entry.view.campaign !== entry.asked) {
    entry.typed = false;
    write(entry);
  }
  await entry.saver.settled();
  return entry.removed || entry.view.campaign === entry.disk;
}

/** `listed`, or its newest version when it has changed since the list was read.
 *  Waits for its writes, so the files it names are the ones on disk. */
export async function settledCampaign(listed: Campaign): Promise<Campaign> {
  const entry = entries.get(listed.id);
  if (!entry) return listed;
  await saveCampaign(listed.id);
  return entry.view.campaign;
}

/** Why the last write of a campaign failed, or undefined when it did not. */
export function saveFailure(id: string): string | undefined {
  const view = entries.get(id)?.view;
  return view?.save.kind === "failed" ? (view.error ?? "") : undefined;
}

/**
 * Keep the files `mission` names on disk while its drawer is open, because
 * Revert can put them back (issue #6716). `take` puts an import into that
 * drawer. Call what this returns when the drawer closes: it deletes the files
 * the campaign on disk no longer names.
 */
export function holdMissionMedia(
  id: string,
  mission: CampaignMission,
  take?: Hold["take"],
): () => Promise<void> {
  const hold: Hold = {
    files: new Set(missionMedia(mission).map((media) => media.file)),
    missionId: mission.id,
    take,
  };
  const held = holds.get(id) ?? new Set();
  holds.set(id, held.add(hold));
  return async () => {
    const left = holds.get(id);
    left?.delete(hold);
    if (left?.size === 0) holds.delete(id);
    const entry = entries.get(id);
    if (!entry) return;
    await entry.saver.settled();
    await deleteDropped(entry);
    letGo(entry);
  };
}

/** Leave on disk every file this campaign has dropped so far. */
export function keepDroppedMedia(id: string): void {
  entries.get(id)?.dropped.clear();
}

/**
 * Delete a campaign and its files. A write that is running finishes first, and
 * those still waiting are not made, so none of them brings the campaign back.
 * When the delete fails, they are made after all.
 */
export function deleteCampaign(id: string): Promise<void> {
  const running = removals.get(id);
  if (running) return running;
  const remove = async () => {
    const entry = entries.get(id);
    if (entry) {
      entry.removed = true;
      clearTimeout(entry.pause);
      entry.pause = undefined;
      await entry.saver.settled();
    }
    try {
      await campaignDelete({ id });
    } catch (e) {
      if (entry) {
        entry.removed = false;
        if (entry.view.campaign !== entry.disk) write(entry);
      }
      throw e;
    }
    if (!entry) return;
    entries.delete(id);
    holdExit(entry);
    for (const listener of listeners) listener();
  };
  const removal = remove().finally(() => removals.delete(id));
  removals.set(id, removal);
  return removal;
}

/** Forget every campaign, written or not. For tests, which share this module. */
export function resetCampaignDocuments(): void {
  for (const entry of entries.values()) {
    entry.removed = true;
    clearTimeout(entry.pause);
    holdExit(entry);
  }
  entries.clear();
  holds.clear();
  loads.clear();
  removals.clear();
}
