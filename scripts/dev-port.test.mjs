import { readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { dirname } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { findFreePort, withDevPort } from "./dev-port.mjs";

vi.spyOn(console, "log").mockImplementation(() => {});

const held = [];
afterEach(async () => {
  await Promise.all(
    held.splice(0).map((server) => new Promise((done) => server.close(done))),
  );
});

/** Holds a port the system picks on one address, and returns its number. */
function hold(host) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, host, () => {
      held.push(server);
      resolve(server.address().port);
    });
  });
}

describe("findFreePort", () => {
  it("keeps a free port", async () => {
    const port = await hold("127.0.0.1");
    await new Promise((done) => held.pop().close(done));
    expect(await findFreePort(port)).toBe(port);
  });

  it.each(["127.0.0.1", "::1"])(
    "passes over a port taken on %s",
    async (host) => {
      const port = await hold(host);
      expect(await findFreePort(port)).toBeGreaterThan(port);
    },
  );
});

describe("withDevPort", () => {
  it("adds nothing when 1430 is free", async () => {
    const env = {};
    expect(await withDevPort(["dev"], env, async () => 1430)).toEqual(["dev"]);
    expect(env.COILBOX_DEV_PORT).toBe("1430");
  });

  it("writes a config file pointing the app at another port", async () => {
    const taken = await hold("127.0.0.1");
    const env = {};
    const args = await withDevPort(["dev", "--release"], env, () =>
      findFreePort(taken),
    );
    const [subcommand, flag, quoted, ...rest] = args;
    expect([subcommand, flag, ...rest]).toEqual([
      "dev",
      "--config",
      "--release",
    ]);
    const file = quoted.slice(1, -1);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      build: { devUrl: `http://localhost:${env.COILBOX_DEV_PORT}` },
    });
    expect(Number(env.COILBOX_DEV_PORT)).toBeGreaterThan(taken);
    rmSync(dirname(file), { recursive: true });
  });

  it.each([
    [["dev", "--config", "mine.json"]],
    [["dev", "--config=mine.json"]],
    [["dev", "-c", "mine.json"]],
  ])("leaves a caller's own config alone: %j", async (args) => {
    const env = {};
    expect(await withDevPort(args, env)).toBe(args);
    expect(env).toEqual({});
  });

  it("does not mistake an app argument for a config", async () => {
    const taken = await hold("::1");
    const args = await withDevPort(["dev", "--", "-c"], {}, () =>
      findFreePort(taken),
    );
    expect(args[1]).toBe("--config");
    rmSync(dirname(args[2].slice(1, -1)), { recursive: true });
  });
});
