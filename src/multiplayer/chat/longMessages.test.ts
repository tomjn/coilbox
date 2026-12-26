/**
 * Reading a very long message takes time in proportion to its length. Each case
 * takes a few milliseconds that way. A reader that goes back over the text for
 * every character took longer than the timeout on every one of them.
 */
import { describe, expect, it, vi } from "vitest";
import { isSetVote, voteStateOf } from "../battle/autohostVote";
import { readBalanceMethod } from "../battle/balanceMethod";
import { settingAnswer } from "../battle/hostSteps";
import { matchMapSuggestion } from "../battle/mapSuggestion";
import type { LobbyState } from "../bindings";
import { emojiQuery } from "./emojiMenu";
import { formatSelection } from "./formatting";
import { mentionQuery } from "./mentionMenu";
import { parseMessage } from "./parseMessage";

vi.setConfig({ testTimeout: 5_000 });

const fill = (unit: string, length = 200_000) =>
  unit.repeat(Math.ceil(length / unit.length));

describe("a very long message", () => {
  it("is read as text when its code block is never closed", () => {
    const text = `\`\`\`${fill("a")}`;
    expect(parseMessage(text)).toEqual([{ type: "text", value: text }]);
  });

  it("is searched for a setting the host changed", () => {
    for (const line of [
      `Global setting changed by ${fill("(a=")}`,
      fill('Global setting "a'),
    ]) {
      expect(settingAnswer([line], "teamSize", 3)).toBeNull();
    }
  });

  it("is searched for a vote", () => {
    for (const line of [
      fill('called a vote for command "', 1_000_000),
      fill('Vote for command "', 1_000_000),
      `Vote for command "${fill('" (')}`,
    ]) {
      expect(voteStateOf([line], isSetVote("teamSize", 3))).toBe("none");
    }
  });

  it("is searched for a balance method", () => {
    for (const text of [
      `Preset "${fill('" (')}`,
      `Global setting changed by a ${fill(" (balanceMode=")}`,
      `balanceMode${fill(" ")}`,
    ]) {
      const state = {
        battles: { "1": { host: "Host", channel: "c" } },
        channels: { c: { messages: [{ from: "Host", at: 5, text }] } },
        dms: {},
      } as unknown as LobbyState;
      expect(readBalanceMethod("spads", state, 1, 0)).toBeNull();
    }
  });

  it("is searched for a map suggestion", () => {
    expect(matchMapSuggestion(`!map${fill(" ")}x\ny`, [])).toBeNull();
  });
});

describe("a very long draft", () => {
  it("opens no menu", () => {
    const draft = `${fill("a")} `;
    expect(mentionQuery(draft, draft.length)).toBeNull();
    expect(emojiQuery(draft, draft.length)).toBeNull();
  });

  it("can be made bold", () => {
    const draft = `a${fill(" ")}a`;
    expect(formatSelection(draft, 0, draft.length, "bold").value).toBe(
      `**${draft}**`,
    );
  });
});
