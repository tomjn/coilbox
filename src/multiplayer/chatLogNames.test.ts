// @vitest-environment happy-dom

import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./store", () => ({
  serverNameFor: (serverKey: string) => serverKey.split("@")[1],
}));

import { accountLabel, sanitizeKey } from "./chatLogNames";

describe("sanitizeKey", () => {
  it("turns the @ and : of a server key into underscores, as the Rust side does", () => {
    expect(sanitizeKey("NAME@LOBBY.RECOILENGINE.ORG:8200")).toBe(
      "NAME_LOBBY.RECOILENGINE.ORG_8200",
    );
  });
});

describe("accountLabel", () => {
  afterEach(() => i18n.loadAndActivate({ locale: "en", messages: {} }));

  it("reads in the chosen language", () => {
    const user = "";
    const server = "";
    i18n.loadAndActivate({
      locale: "fr",
      messages: { [msg`${user} on ${server}`.id]: "Fixture {server}: {user}" },
    });
    expect(accountLabel("bob_lobby.example_8200", [])).toBe(
      "Fixture lobby.example:8200: bob",
    );
  });

  it("keeps underscores that belong to the username", () => {
    expect(accountLabel("my_name_lobby.example_8200", [])).toBe(
      "my_name on lobby.example:8200",
    );
  });

  it("shows a folder name it cannot read as it is", () => {
    expect(accountLabel("odd", [])).toBe("odd");
  });
});
