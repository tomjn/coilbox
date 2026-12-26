/** Issue #6821: the reason a mutator is out of date follows the app language. */
import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { afterEach, describe, expect, it } from "vitest";
import { staleReason } from "./staleReason";

afterEach(() => {
  i18n.loadAndActivate({ locale: "en", messages: {} });
});

describe("staleReason", () => {
  const changed = { kind: "baseChecksum", built: "a", now: "b" } as const;

  it("is English without a translation", () => {
    expect(staleReason(changed)).toBe(
      "the game has changed since it was built",
    );
    expect(staleReason({ kind: "manifest", built: 3, now: 4 })).toBe(
      "built from compatibility version 3, now 4",
    );
    expect(staleReason({ kind: "writer", built: 1, now: 2 })).toBe(
      "written by an older coilbox (writer 1, now 2)",
    );
  });

  it("uses the language the app is in when it is read", () => {
    i18n.loadAndActivate({
      locale: "de",
      messages: {
        [msg`the game has changed since it was built`.id]: "Fixture changed",
      },
    });
    expect(staleReason(changed)).toBe("Fixture changed");
  });
});
