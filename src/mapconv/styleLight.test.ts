import { describe, expect, it } from "vitest";
import type { MapinfoRead } from "./bindings";
import { changeLook, type GivenLook, putLook, undoLook } from "./changeLook";
import { LOOK_SKIES, PLAIN_SKY, STYLE_SKIES } from "./lookSkies";
import { lookCalled, PLAIN, shownLook, skyOf } from "./looks";
import { emptyMapDoc, type MapDoc, type TileLook } from "./mapDoc";
import {
  defaultMapinfoDraft,
  type MapinfoDraft,
  toMapinfoForm,
} from "./mapinfoForm";
import { ROOM_STYLES } from "./roomGround";
import {
  choseLight,
  choseSky,
  hasStyleLight,
  roomFog,
  styleLook,
  styleOfSky,
} from "./styleLight";
import { ENGINE, type MapinfoFile, type PageInfo } from "./tileLook";

const NO_FILE: MapinfoFile = { form: null, settings: [] };
const page = (
  draft: Partial<MapinfoDraft> = {},
  file: MapinfoFile = NO_FILE,
): PageInfo => ({
  ...{ draft: { ...defaultMapinfoDraft, ...draft }, ground: undefined, file },
});
const docOf = (tileLook?: TileLook): MapDoc => ({
  ...emptyMapDoc(),
  ...(tileLook && { tileLook }),
});
const temperate = skyOf(lookCalled("temperate") ?? PLAIN) as TileLook;
const picture = (raw: string) => ({
  other: [{ path: ["atmosphere", "skyBox"], kind: "text" as const, raw }],
});
/** What a look leaves in the form. */
function given(
  next: TileLook,
  from: PageInfo,
  last?: TileLook,
  kept: GivenLook | null = null,
  all = false,
) {
  const change = changeLook(next, false, last, kept, from, false, all);
  const { file } = from;
  const { form, put, before } = putLook(
    { draft: from.draft, fills: new Map() },
    change.put,
    file,
  );
  return {
    page: { ...from, draft: form.draft },
    given: change.given,
    undo: () => undoLook(form, put, before, false).form.draft,
  };
}

describe("the fog of a map with rooms", () => {
  const CLEAR = { fogStart: 0.995, fogEnd: 1 };

  it("starts out of sight where the author chose none", () => {
    expect(roomFog(page())).toEqual(CLEAR);
    expect(roomFog(page(PLAIN_SKY))).toEqual(CLEAR);
    const written = { fogStart: 0.1, fogEnd: 1 } as MapinfoRead;
    expect(roomFog(page({}, { form: written, settings: [] }))).toEqual(CLEAR);
  });

  it("is the author's where there is one", () => {
    expect(roomFog(page({ fogStart: "0.3" }))).toEqual({});
    const file = { form: { fogStart: 0.3 } as MapinfoRead, settings: [] };
    expect(roomFog(page({}, file))).toEqual({});
  });
});

describe("whether a style may light a map", () => {
  it("may on a new map, a new Blank map, and one that has the engine's own values", () => {
    const written = toMapinfoForm({ ...defaultMapinfoDraft, ...ENGINE });
    const file = { form: written as MapinfoRead, settings: [] };
    expect(choseLight(docOf(), page())).toBe(false);
    expect(choseLight(docOf(), page(PLAIN_SKY))).toBe(false);
    expect(choseLight(docOf(), page({}, file))).toBe(false);
  });

  it.each<[string, PageInfo, MapDoc?]>([
    ["a colour of the sky", page({ ...PLAIN_SKY, skyColor: "#ff0000" })],
    ["a sun", page({ sunDir: ["1", "1", "0"] })],
    ["a light of units", page({ unitAmbientColor: "#102030" })],
    ["a picture of the sky", page(picture("my_sky.dds"))],
    [
      "a sky in its file",
      page({}, { form: { skyColor: [1, 0, 0] }, settings: [] }),
    ],
    ["a Look", page(LOOK_SKIES["coilbox temperate"]), docOf(temperate)],
  ])("may not on a map with %s of its author", (_, info, doc = docOf()) => {
    expect(choseLight(doc, info)).toBe(true);
  });

  it("may where the map has the light of another style", () => {
    const doc = docOf(styleLook("dim"));
    expect(choseLight(doc, page(STYLE_SKIES["coilbox dim"]))).toBe(false);
  });
});

describe("whether the sky is the author's", () => {
  it("does not count the light or what a style gave", () => {
    expect(choseSky(docOf(), page({ sunDir: ["1", "1", "0"] }))).toBe(false);
    const doc = docOf(styleLook("flagship"));
    const own = STYLE_SKIES["coilbox flagship"];
    expect(choseSky(doc, page(own))).toBe(false);
    expect(choseSky(doc, page({ ...own, skyColor: "#ff0000" }))).toBe(true);
    expect(choseSky(docOf(temperate), page())).toBe(true);
  });
});

describe("the light of a style", () => {
  it("is there for each, with the same light on units as on the ground", () => {
    for (const style of ROOM_STYLES) {
      const { page: info } = given(styleLook(style), page(PLAIN_SKY));
      expect(hasStyleLight(style, info)).toBe(true);
      expect(info.draft.unitAmbientColor).toBe(info.draft.groundAmbientColor);
      expect(info.draft.unitDiffuseColor).toBe(info.draft.groundDiffuseColor);
      expect(styleOfSky(`coilbox ${style}`)).toBe(style);
    }
    expect(styleOfSky("coilbox metal")).toBeUndefined();
  });

  it("leaves the water and goes with one undo, also after another style", () => {
    const own = page({ ...PLAIN_SKY, waterSurfaceColor: "#123456" });
    const first = given(styleLook("flagship"), own);
    expect(first.page.draft.waterSurfaceColor).toBe("#123456");
    expect(first.undo()).toEqual(own.draft);
    const second = given(
      ...([styleLook("dim"), first.page] as const),
      ...([styleLook("flagship"), first.given] as const),
    );
    expect(hasStyleLight("dim", second.page)).toBe(true);
    expect(second.undo()).toEqual(first.page.draft);
  });

  it("keeps what the author has changed since, unless it is asked for", () => {
    const first = given(styleLook("flagship"), page(PLAIN_SKY));
    const typed = {
      ...first.page,
      draft: { ...first.page.draft, sunColor: "#ff0000" },
    };
    const last = [styleLook("flagship"), first.given] as const;
    const next = given(styleLook("dim"), typed, ...last);
    expect(next.page.draft.sunColor).toBe("#ff0000");
    expect(next.page.draft.skyColor).toBe(STYLE_SKIES["coilbox dim"].skyColor);
    const asked = given(styleLook("flagship"), typed, ...last, true);
    expect(hasStyleLight("flagship", asked.page)).toBe(true);
    expect(asked.undo()).toEqual(typed.draft);
  });

  it("leaves the picture of the sky, and takes the sky of a Look out", () => {
    const own = page(picture("my_sky.dds"));
    const lit = given(styleLook("dim"), own);
    expect(lit.page.draft.other).toEqual(own.draft.other);
    const looked = given(temperate, page(PLAIN_SKY));
    const next = given(
      ...([styleLook("dim"), looked.page, temperate, looked.given] as const),
    );
    expect(next.page.draft.waterAbsorb).toEqual(
      defaultMapinfoDraft.waterAbsorb,
    );
    expect(next.undo()).toEqual(looked.page.draft);
  });

  it("goes with the Look called Plain", () => {
    const doc = docOf(styleLook("dim"));
    const info = page(STYLE_SKIES["coilbox dim"]);
    expect(shownLook(doc, info)).toBe(shownLook(docOf(), page()));
  });
});
