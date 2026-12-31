import { i18n } from "@lingui/core";
import { describe, expect, it } from "vitest";
import { atlasName } from "./atlasName";
import { STYLE_NAMES, stylePack } from "./indoor/styles";

const nameOf = (packId: string) => atlasName({ packId }, i18n);

describe("atlasName", () => {
  it("calls the indoor atlases what the Rooms tool calls its styles", () => {
    expect(nameOf("coilbox-indoor")).toBe("Military base");
    expect(nameOf("coilbox-indoor-dim")).toBe("Dim base");
  });

  it("has a name for each style that ships", () => {
    const ids = STYLE_NAMES.filter((style) => style !== "military").map(
      (style) => stylePack(style).id,
    );
    expect(ids.filter((id) => nameOf(id) === id)).toEqual([]);
  });

  it("calls any other atlas by its pack", () => {
    expect(nameOf("indoor-rust")).toBe("indoor-rust");
  });
});
