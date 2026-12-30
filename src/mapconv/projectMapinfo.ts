import { useSetting } from "@picoframe/frame";
import { useEffect, useRef } from "react";
import { onBeforeExit } from "@/lib/beforeExit";
import {
  readStoredSettingIfInstalled,
  settingsWritten,
} from "@/lib/storedSetting";
import { type FormDraft, useCompileDraft } from "./drafts";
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
  home: string;
  mapinfo: MapinfoDraft;
  ground: GroundDetail | undefined;
  form: FormDraft | undefined;
}

/** The form that the Compile page has kept for the project with a given home. */
export function useKeptForm() {
  const [saved] = useSetting<Record<string, Saved>>(KEY, {});
  return (home: string) => saved[home]?.form;
}

/** The folders that projects write their maps to when those are not their own. */
export function useWrittenFolders(): string[] {
  const [saved] = useSetting<Record<string, Saved>>(KEY, {});
  return Object.values(saved).flatMap(({ form }) => form?.outDir || []);
}

/**
 * Keeps what a new project starts with when it is made, so it has that however it is opened
 * first (issue #7479). It takes the place of everything kept for an earlier project in the
 * same folder, and of the draft, which can be of that one too.
 */
export function useKeepNewProject() {
  const [saved, setSaved] = useSetting<Record<string, Saved>>(KEY, {});
  const [, setDraft] = useCompileDraft();
  return (home: string, start: Partial<MapinfoDraft>, form: FormDraft) => {
    const mapinfo = readSavedMapinfo(start);
    // Making a map takes a while, and other projects can have changed since the last render.
    const now = readStoredSettingIfInstalled(KEY, saved);
    setSaved({ ...now, [home]: { mapinfo, form } });
    setDraft({ ...form, outDir: home, mapinfo });
  };
}

/**
 * The Compile page's settings, kept for each project, so opening one brings back
 * its own (issues #6193 and #6637). The draft holds only the map last worked on. No `form` keeps none, for one that is still being
 * filled from a folder. Returns what was kept for a project.
 *
 * A project is named by its `home`, the output folder that it started with, which is what
 * coilbox has always kept them by. The folder that the author chooses for the map later is
 * in `form` and names nothing (issue #6641).
 */
export function useProjectMapinfo(
  home: string,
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
    const { [held.home]: _, ...rest } = latest.current;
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
            [held.home]: held.form ? { ...info, form: held.form } : info,
          };
    store.current(latest.current);
  };
  const keepRef = useRef(keep);
  keepRef.current = keep;

  useEffect(() => {
    // Switching folders writes the old folder's change into the old folder.
    const held = pending.current;
    if (held && held.home !== home) keepRef.current(held);
    if (!home) return;
    const next = { home, mapinfo, ground, form };
    pending.current = next;
    const id = setTimeout(() => keepRef.current(next), 400);
    return () => clearTimeout(id);
  }, [home, mapinfo, ground, form]);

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
