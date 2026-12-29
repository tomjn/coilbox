import { useSetting } from "@picoframe/frame";
import type {
  DecompileTake,
  MapAppearance,
  MapInfo,
  MapinfoRead,
} from "./bindings";
import type { GivenLook } from "./changeLook";
import type { GroundDetail } from "./groundDetail";
import { defaultMapinfoDraft, type MapinfoDraft } from "./mapinfoForm";
import {
  type AdvancedCompileOpts,
  defaultAdvanced,
} from "./pages/components/AdvancedOptions";

/**
 * Working drafts for the Compile and Decompile pages, persisted through the
 * frame settings store. The pages hold their inputs in local state for snappy
 * editing; these drafts back that state so navigating away (or restarting)
 * doesn't lose the form — and, because the 3D preview is path-driven, restoring
 * the paths brings the preview back for free.
 */

export interface CompileDraft {
  maintexture: string;
  outDir: string;
  /** The folder that names the project the form belongs to, while its map is written to
   * another one. */
  home?: string;
  outSuffix: string;
  /** Compression type as a string; falls back to the config default when unset. */
  ct?: string;
  advanced: AdvancedCompileOpts;
  /** Absent in drafts saved before the `mapinfo.lua` fields existed. */
  mapinfo?: MapinfoDraft;
  /** Absent until the Ground detail section is changed or written. */
  ground?: GroundDetail;
  /** The output folder of a new map that gets its ground detail written after
   * its first compile (#6102). */
  groundAfterCompile?: string;
  /** The decompiled folder whose `mapinfo.lua` a new one starts from. */
  mapinfoSeed?: string | null;
  /** The decompiled heightmap that clamping was turned off for. */
  noclampFor?: string | null;
  /** What the look that the map was given took the place of. */
  givenLook?: GivenLook;
  /** The heights that were read from the map beside a texture, not typed. */
  fileHeights?: FileHeights;
  /** The open sections of the settings panel. Absent in drafts saved before they were kept. */
  openSections?: string[];
}

/** The Min and Max height a texture's own map gave the form. */
export interface FileHeights {
  texture: string;
  minh?: string;
  maxh?: string;
}

/** The part of the form that a project keeps beside its map info. */
export type FormDraft = Omit<
  CompileDraft,
  "outDir" | "home" | "mapinfo" | "ground"
> & {
  /** Where the project's map is written, when that is not its own folder (#6641). */
  outDir?: string;
};

export const defaultCompileDraft: CompileDraft = {
  maintexture: "",
  outDir: "",
  outSuffix: "",
  advanced: defaultAdvanced,
  mapinfo: defaultMapinfoDraft,
};

export function useCompileDraft() {
  return useSetting<CompileDraft>("mapconv.compileDraft", defaultCompileDraft);
}

/** The decompile result panel's data — persisted so its preview survives nav. */
export interface DecompileResult {
  directory: string;
  /** What was taken. Absent means everything. */
  take?: DecompileTake;
  /** The `.smf` that was read. Absent in drafts saved before it was returned. */
  smfPath?: string;
  mapInfo?: MapInfo | null;
  minimap?: string | null;
  appearance?: MapAppearance | null;
  /** Raw-bytes `data:` URL of the map's skybox DDS, if it ships one. */
  skyboxSrc?: string | null;
  /**
   * What the map's `mapinfo.lua` sets, start positions included. `form` is null
   * when the map has none or it cannot be read, which `error` then explains.
   * Absent until it has been read.
   */
  settings?: { form: MapinfoRead | null; error?: string };
}

export interface DecompileDraft {
  inputPath: string;
  result: DecompileResult | null;
  /**
   * The Extract mip levels box. Drafts from before it was ticked at first have it as
   * `mips`, which is not read, because they hold false where nobody chose it (issue #7419).
   */
  extractMips?: boolean;
  /** The Take choice. Absent means everything. */
  take?: DecompileTake;
  /** Where a folder of maps is decompiled into. */
  outputFolder?: string;
}

export const defaultDecompileDraft: DecompileDraft = {
  inputPath: "",
  result: null,
};

export function useDecompileDraft() {
  return useSetting<DecompileDraft>(
    "mapconv.decompileDraft",
    defaultDecompileDraft,
  );
}
