import { afterEach, describe, expect, it } from "vitest";
import { i18n } from ".";
import { lowerFirstMidSentence, lowerMidSentence } from "./midSentence";

const activate = (locale: string) =>
  i18n.loadAndActivate({ locale, messages: {} });

afterEach(() => activate("en"));

describe("a name put inside a sentence", () => {
  it("is written small in English and French", () => {
    for (const locale of ["en", "fr"]) {
      activate(locale);
      expect(lowerMidSentence("Planet Wars")).toBe("planet wars");
      expect(lowerFirstMidSentence("Planet Wars")).toBe("planet Wars");
    }
  });

  it("keeps its capitals in German", () => {
    for (const locale of ["de", "de-AT"]) {
      activate(locale);
      expect(lowerMidSentence("Metall pro Minute")).toBe("Metall pro Minute");
      expect(lowerFirstMidSentence("Bedingung")).toBe("Bedingung");
    }
  });
});
