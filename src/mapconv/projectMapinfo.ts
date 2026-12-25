import { useSetting } from "@picoframe/frame";
import { useEffect, useRef } from "react";
import { onBeforeExit } from "@/lib/beforeExit";
import { settingsWritten } from "@/lib/storedSetting";
import type { FormDraft } from "./drafts";
import { type GroundDetail, readSavedGroundDetail } from "./groundDetail";
import {
  defaultMapinfoDraft,
  type MapinfoDraft,
  readSavedMapinfo,
} from "./mapinfoForm";

const KEY = "mapconv.projectMapinfo";

interface Saved {
  /** Absent when nothing was set, so the folder's mapinfo.lua is read. */
  mapinfo?: MapinfoDraft;
  ground?: GroundDetail;
  /** The rest of the form. Absent in what was kept before issue #6637. */
  form?: FormDraft;
}

interface Pending {
  outDir: string;
  mapinfo: MapinfoDraft;
  ground: GroundDetail | undefined;
  form: FormDraft | undefined;
}

/** Whether the Compile page has kept its form for a folder. */
export function useHasKeptForm() {
  const [saved] = useSetting<Record<string, Saved>>(KEY, {});
  return (dir: string) => saved[dir]?.form !== undefined;
}

/**
 * The Compile page's settings, kept for each output folder, so opening a
 * project brings back its own (issues #6193 and #6637). The draft holds only
 * the map last worked on. No `form` keeps none, for one that is still being
 * filled from a folder. Returns what was kept for a folder.
 */
export function useProjectMapinfo(
  outDir: string,
  mapinfo: MapinfoDraft,
  ground: GroundDetail | undefined,
  form?: FormDraft,
) {
  const [saved, setSaved] = useSetting<Record<string, Saved>>(KEY, {});
  const latest = useRef(saved);
  latest.current = saved;
  const store = useRef(setSaved);
  store.current = setSaved;
  // The change waiting for its 400ms, with the folder it was made for.
  const pending = useRef<Pending | null>(null);

  const keep = (held: Pending) => {
    pending.current = null;
    const { [held.outDir]: _, ...rest } = latest.current;
    // Nothing set is not kept, so the folder's mapinfo.lua is read instead.
    const empty =
      held.ground === undefined &&
      JSON.stringify(held.mapinfo) === JSON.stringify(defaultMapinfoDraft);
    const info = empty ? {} : { mapinfo: held.mapinfo, ground: held.ground };
    latest.current =
      empty && !held.form
        ? rest
        : {
            ...rest,
            [held.outDir]: held.form ? { ...info, form: held.form } : info,
          };
    store.current(latest.current);
  };
  const keepRef = useRef(keep);
  keepRef.current = keep;

  useEffect(() => {
    // Switching folders writes the old folder's change into the old folder.
    const held = pending.current;
    if (held && held.outDir !== outDir) keepRef.current(held);
    if (!outDir) return;
    const next = { outDir, mapinfo, ground, form };
    pending.current = next;
    const id = setTimeout(() => keepRef.current(next), 400);
    return () => clearTimeout(id);
  }, [outDir, mapinfo, ground, form]);

  // Leaving the page or closing the app writes a change that is still waiting.
  useEffect(() => {
    const flush = () => {
      if (pending.current) keepRef.current(pending.current);
    };
    const stop = onBeforeExit(() => {
      flush();
      return settingsWritten();
    });
    return () => {
      stop();
      flush();
    };
  }, []);

  return (dir: string) => {
    const own = latest.current[dir];
    return (
      own && {
        mapinfo: own.mapinfo && readSavedMapinfo(own.mapinfo),
        ground: readSavedGroundDetail(own.ground),
        form: own.form,
      }
    );
  };
}
