import { i18n } from "@lingui/core";
import { afterEach, describe, expect, it } from "vitest";
import {
  DOOR_STATE_NAMES,
  DOOR_WIDTHS,
  featureName,
  INDOOR_PIECES,
} from "@/lego/indoorPieces";
import { messages } from "@/locales/de/messages.po";
import { featureLabel, splitPieces } from "./indoorFeatures";
import { indoorName } from "./indoorNames";

const inGerman = () => {
  i18n.load("de", messages);
  i18n.activate("de");
};
afterEach(() => i18n.activate("en"));

describe("the names of indoor pieces", () => {
  it("are the English ones in English", () => {
    for (const { label } of INDOOR_PIECES)
      expect(indoorName(label)).toBe(label);
  });

  it("are all in the language of the app", () => {
    inGerman();
    expect(indoorName("Wall bay, plain A")).toBe("Wandfeld, schlicht A");
    expect(indoorName("Fallen plates")).toBe("Herabgefallene Platten");
    const doors = DOOR_WIDTHS.flatMap((width) =>
      DOOR_STATE_NAMES.map((state) => `door_${width}_${state}`),
    );
    for (const door of doors)
      expect(featureLabel(`cbi_${door}_whole`)).toMatch(/^Tür \d+, /);
    // An author sees the parts of a door only as a whole door.
    for (const { name, label } of INDOOR_PIECES)
      if (!/^door-\d/.test(name) && !/^(Normal|Console)/.test(label))
        expect(indoorName(label), label).not.toBe(label);
  });

  it("are in the picker with the props before the walls", () => {
    const types = INDOOR_PIECES.map(({ name }) => ({
      name: featureName(name),
    })) as unknown as Parameters<typeof splitPieces>[0];
    const names = splitPieces(types).pieces.map(({ piece }) => piece);
    expect(names.indexOf("Crate stack")).toBeLessThan(
      names.indexOf("Wall bay, vent"),
    );
    expect(names).toContain("Metal spot, rich");
  });
});
