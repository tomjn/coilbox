// @vitest-environment happy-dom
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GameItem } from "@/content/bindings";
import { lightIn, useGameLight } from "./gameLight";

const m = vi.hoisted(() => ({
  /** The files of each archive. */
  archives: {} as Record<string, Record<string, string>>,
  reads: 0,
}));
vi.mock("@/content/bindings", () => ({
  unitsyncArchiveTree: async ({ archive }: { archive: string }) => ({
    files: Object.keys(m.archives[archive] ?? {}).map((path) => ({ path })),
  }),
  unitsyncArchiveFile: async (from: { archive: string; file: string }) => {
    m.reads++;
    return { kind: "text", text: m.archives[from.archive][from.file] };
  },
}));
vi.mock("@/blueprint/fileIO", () => ({ appFileIO: {} }));

const bins = (own: string, shared: string) => `
local OPTION_NORMALMAPPING = 2
local defaultBitShaderOptions = OPTION_SHADOWMAPPING${shared}
uniformBins = {
	defaultunit = {
		bitOptions = defaultUnitBitShaderOptions + OPTION_NORMALMAPPING,
	},
	feature = {
		bitOptions = defaultBitShaderOptions + OPTION_PBROVERRIDE,
	},
	featurepbr = {
		-- any feature with featureDef.customParams.cuspbr
		bitOptions = ${own},
		brightnessFactor = 1.3,
	},
}
local nightFactorBins = {tree = 1.3, featurepbr = 1.3}`;
const BUMPS = " + OPTION_NORMALMAPPING + OPTION_MODELSFOG";

afterEach(cleanup);

describe("how a game lights features", () => {
  it("is the engine's own without the gadget", () => {
    expect(lightIn(null, null)).toBe("engine");
  });

  it("has bumps where the options of such features have them", () => {
    // Beyond All Reason keeps them in the gadget, and Splinter Faction beside it.
    const shared = bins("defaultBitShaderOptions", BUMPS);
    expect(lightIn(shared, null)).toBe("bumps");
    expect(lightIn("", shared)).toBe("bumps");
    const own = bins("defaultBitShaderOptions + OPTION_NORMALMAPPING", "");
    expect(lightIn("", own)).toBe("bumps");
  });

  it("has none in Zero-K, whose units alone have them", () => {
    const text = bins("defaultBitShaderOptions", " + OPTION_MODELSFOG");
    expect(lightIn("", text)).toBe("metal");
  });

  it("has bumps where the options are not to be found", () => {
    expect(lightIn("uniformBins = Read()", null)).toBe("bumps");
  });
});

describe("useGameLight", () => {
  const game = (name: string, ...needs: string[]) =>
    ({
      name,
      primaryArchive: { name },
      dependencyArchives: needs.map((need) => ({ name: need })),
    }) as unknown as GameItem;
  const light = (of: GameItem | undefined) =>
    renderHook(() => useGameLight("/engine", "/data", of)).result;

  it("reads the gadget from the game, or from one that it is built on", async () => {
    m.archives = {
      "sf.sdz": {
        "LuaRules/Gadgets/cus_gl4.lua": "",
        "LuaRules/Configs/cus_defs.lua": bins("defaultBitShaderOptions", ""),
      },
      "mutator.sdd": { "modinfo.lua": "" },
      "mf.sdz": { "modinfo.lua": "" },
    };
    const own = light(game("sf.sdz"));
    expect(own.current).toEqual({ light: undefined, loading: true });
    await waitFor(() => expect(own.current.light).toBe("metal"));
    const mutator = light(game("mutator.sdd", "sf.sdz"));
    await waitFor(() => expect(mutator.current.light).toBe("metal"));
    const engine = light(game("mf.sdz"));
    await waitFor(() => expect(engine.current.light).toBe("engine"));
    // Once for a game.
    const reads = m.reads;
    const again = light(game("sf.sdz"));
    await waitFor(() => expect(again.current.light).toBe("metal"));
    expect(m.reads).toBe(reads);
  });

  it("says nothing of a game that cannot be read, or of none", async () => {
    const broken = light(game("gone.sdz"));
    await waitFor(() => expect(broken.current.loading).toBe(false));
    expect(broken.current.light).toBeUndefined();
    expect(light(undefined).current).toEqual({
      light: undefined,
      loading: false,
    });
  });
});
