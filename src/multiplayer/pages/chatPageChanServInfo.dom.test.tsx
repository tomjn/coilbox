// @vitest-environment happy-dom

/**
 * When the Chat page asks ChanServ who runs a channel (issue #6834). The answer
 * is all that shows a channel's founder and operators their controls, and each
 * connection starts without it, so it is asked once for each channel on each
 * connection, and again after a reconnect.
 */

import { act, cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ActiveConversation } from "../chat/conversation";

const wire = vi.hoisted(() => ({
  /** Every raw line sent, as `key line`. */
  sent: [] as string[],
  connections: {} as Record<string, unknown>,
  /** The sidebar's own way to open a conversation. */
  select: (_key: string, _desc: ActiveConversation["desc"]) => {},
}));

vi.mock("../bindings", () => ({
  mpSend: async ({ serverKey, line }: { serverKey: string; line: string }) => {
    wire.sent.push(`${serverKey} ${line}`);
  },
}));
vi.mock("../store", () => ({
  useMultiplayer: () => ({
    connections: wire.connections,
    activeKey: null,
    markSeen: () => {},
    forgetChannel: () => {},
    openLoginPopover: () => {},
  }),
  useConnection: (key: string | null) =>
    key ? (wire.connections[key] ?? null) : null,
  useProtocolServers: () => [],
}));
vi.mock("@/notify/notify", () => ({ notify: async () => {} }));
vi.mock("../RevealedRouteGate", () => ({
  RevealedRouteGate: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../battle/leaveBattle", () => ({ leaveBattle: async () => {} }));
vi.mock("../chat/ConversationSidebar", () => ({
  ConversationSidebar: ({ onSelect }: { onSelect: typeof wire.select }) => {
    wire.select = onSelect;
    return null;
  },
}));
vi.mock("../chat/ChatPane", () => ({ ChatPane: () => null }));
vi.mock("../chat/ChannelBrowser", () => ({ ChannelBrowser: () => null }));
vi.mock("../chat/ChannelTopicMenu", () => ({ ChannelTopicMenu: () => null }));
vi.mock("../chat/MemberActionsMenu", () => ({ MemberActionsMenu: () => null }));
vi.mock("../chat/MemberList", () => ({ MemberList: () => null }));
vi.mock("../chat/openConversations", () => ({ useOpenConversation: () => {} }));
vi.mock("../chat/useConversation", () => ({
  useConversation: () => ({ members: [], messages: [], total: 0 }),
}));
vi.mock("../chat/useIsHighlighted", () => ({
  useIsHighlighted: () => () => false,
}));
vi.mock("../chat/usePlayerActions", () => ({
  usePlayerActions: () => () => ({}),
}));
vi.mock("../ignore", () => ({
  useIgnoreActions: () => ({ has: () => false, toggle: () => {} }),
}));
vi.mock("../notes", () => ({
  useNoteActions: () => ({ get: () => "", set: () => {} }),
}));
vi.mock("../statsRelation", () => ({ useStatsRelations: () => () => null }));
vi.mock("../useNameMark", () => ({ useNameMark: () => () => null }));

import ChatRoute from "./ChatPage";

const A = "AF@one.example:8200";
const B = "AF@two.example:8200";
const ask = (key: string, channel = "main") =>
  `${key} SAYPRIVATE ChanServ :info ${channel}`;

const page = () => (
  <MemoryRouter>
    <ChatRoute />
  </MemoryRouter>
);
let view: ReturnType<typeof render>;

/** Give a connection these channels, live or dropped, and draw the page again. */
async function set(key: string, channels: string[], live = true) {
  wire.connections = {
    ...wire.connections,
    [key]: {
      serverKey: key,
      live,
      mirror: {
        state: {
          myUsername: "AF",
          compflags: [],
          users: {},
          battles: {},
          channels: Object.fromEntries(
            channels.map((name) => [
              name,
              { name, founder: null, operators: [], members: [] },
            ]),
          ),
        },
      },
    },
  };
  await act(async () => view.rerender(page()));
}

const open = (key: string, name = "main") =>
  act(async () => wire.select(key, { kind: "channel", name }));

beforeEach(async () => {
  wire.sent.length = 0;
  wire.connections = {};
  view = render(page());
  await set(A, ["main"]);
  await set(B, ["main"]);
});
afterEach(cleanup);

it("asks on each server that has the channel, once each", async () => {
  await open(A);
  await open(B);
  expect(wire.sent).toEqual([ask(A), ask(B)]);

  await open(A);
  // A message in the channel is a new state, and no reason to ask.
  await set(A, ["main"]);
  expect(wire.sent).toHaveLength(2);
});

it("asks again after a reconnect, once the channel is joined again", async () => {
  await open(A);
  await set(A, ["main"], false);
  await set(A, []);
  expect(wire.sent).toEqual([ask(A)]);

  await set(A, ["main"]);
  expect(wire.sent).toEqual([ask(A), ask(A)]);
});

it("asks again after a reconnect that happened behind another server", async () => {
  await open(A);
  await open(B);
  await set(A, ["main"], false);
  await set(A, []);
  await set(A, ["main"]);
  expect(wire.sent).toEqual([ask(A), ask(B)]);

  await open(A);
  expect(wire.sent).toEqual([ask(A), ask(B), ask(A)]);
});

it("asks again after the channel is left and joined again", async () => {
  await open(A);
  await set(A, []);
  await set(A, ["main"]);
  expect(wire.sent).toEqual([ask(A), ask(A)]);
});
