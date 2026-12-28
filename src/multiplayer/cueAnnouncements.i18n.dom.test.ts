// @vitest-environment happy-dom
import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const announce = vi.hoisted(() => vi.fn<(text: string) => void>());
vi.mock("@/sound/context", () => ({ announce, flashTaskbar: () => {} }));
vi.mock("@/sound/play", () => ({ playEvent: () => {} }));

import { triggerMentionCue } from "./chat/mentionCue";
import { triggerIngameCue } from "./ingameCue";

const host = "bob";
const from = "bob";

beforeEach(() => {
  announce.mockReset();
  i18n.loadAndActivate({
    locale: "fr",
    messages: {
      [msg`${host} launched the game`.id]: "Fixture launch {host}",
      [msg`${from} mentioned you`.id]: "Fixture mention {from}",
    },
  });
});

afterEach(() => i18n.loadAndActivate({ locale: "en", messages: {} }));

it("announces a game launch in the chosen language", () => {
  triggerIngameCue("al_ice");
  expect(announce).toHaveBeenCalledWith("Fixture launch al_ice");
});

it("announces a mention in the chosen language", () => {
  triggerMentionCue("al_ice");
  expect(announce).toHaveBeenCalledWith("Fixture mention al_ice");
});
