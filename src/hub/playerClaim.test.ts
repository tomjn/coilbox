import { expect, it, vi } from "vitest";

const sent = vi.hoisted(() => ({
  answer: { status: 200, body: {} as unknown },
}));

vi.mock("@tauri-apps/api/core", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@tauri-apps/api/core")),
  invoke: async () => ({ success: true, data: sent.answer }),
}));

const { claimPlayerPage, lobbyAccountNumber } = await import("./playerClaim");

const HUB = "https://hub.example";
const claim = { host: "lobby.example.org", port: 8200, account: 4001 };

it("reads a lobby account number, and nothing the hub would refuse", () => {
  expect(lobbyAccountNumber("4001")).toBe(4001);
  expect(lobbyAccountNumber(" 4001 ")).toBe(4001);
  expect(lobbyAccountNumber("0")).toBeNull();
  expect(lobbyAccountNumber("")).toBeNull();
  expect(lobbyAccountNumber(undefined)).toBeNull();
  expect(lobbyAccountNumber("-5")).toBeNull();
  expect(lobbyAccountNumber("12ab")).toBeNull();
  expect(lobbyAccountNumber("9".repeat(20))).toBeNull();
});

it("reads claimed and waiting, with the page when it is on the hub", async () => {
  const page = `${HUB}/players/example/4001`;
  sent.answer = { status: 200, body: { state: "claimed", page } };
  expect(await claimPlayerPage(HUB, claim)).toEqual({ kind: "claimed", page });

  sent.answer = { status: 200, body: { state: "waiting", page: null } };
  expect(await claimPlayerPage(HUB, claim)).toEqual({
    kind: "waiting",
    page: null,
  });
});

it("refuses with the hub's words, or its own for a 401 and an unreadable 200", async () => {
  sent.answer = { status: 400, body: { error: "Send JSON." } };
  expect(await claimPlayerPage(HUB, claim)).toEqual({
    kind: "refused",
    reason: "Send JSON.",
  });

  sent.answer = { status: 401, body: { error: "token" } };
  const refused = await claimPlayerPage(HUB, claim);
  expect(refused.kind).toBe("refused");
  expect(refused.kind === "refused" && refused.reason).toContain("sign-in");

  sent.answer = { status: 200, body: { state: "mystery" } };
  expect((await claimPlayerPage(HUB, claim)).kind).toBe("refused");
});
