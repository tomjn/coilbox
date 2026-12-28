import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { afterEach, describe, expect, it } from "vitest";
import {
  battleKeyFor,
  battlePasswordProblem,
  battlePasswordRefusal,
  IMPORT_CODE_LINK_PREFIX,
  MAX_CODE_LENGTH,
  MAX_FIELD_LENGTH,
  MAX_LINK_CODE_LENGTH,
  MAX_LINK_LENGTH,
  openScreenRoute,
  parseDeepLink,
} from "./parse";

describe("parseDeepLink", () => {
  describe("rejects malformed input", () => {
    it("rejects an empty string", () => {
      expect(parseDeepLink("")).toEqual({
        kind: "invalid",
        reason: expect.any(String),
      });
    });

    it("rejects a non-coilbox scheme", () => {
      const r = parseDeepLink("https://example.com/join?battle=1");
      expect(r.kind).toBe("invalid");
    });

    it("rejects total garbage", () => {
      expect(parseDeepLink("not a url at all").kind).toBe("invalid");
    });

    it("rejects an unknown action", () => {
      const r = parseDeepLink("coilbox://frobnicate?x=1");
      expect(r).toMatchObject({ kind: "invalid" });
    });
  });

  // A room on somebody's own machine (issue #1612), which is the address and
  // port a host would otherwise be reading out over voice chat.
  describe("room", () => {
    it("parses an address and a port", () => {
      expect(
        parseDeepLink("coilbox://room?address=192.168.1.45&port=8200"),
      ).toEqual({ kind: "room", address: "192.168.1.45", port: 8200 });
    });

    it("takes a hostname, because a room can be behind one", () => {
      expect(
        parseDeepLink("coilbox://room?address=tom-laptop.local&port=8200"),
      ).toMatchObject({ address: "tom-laptop.local" });
    });

    it("rejects a link with no address", () => {
      expect(parseDeepLink("coilbox://room?port=8200").kind).toBe("invalid");
    });

    // Guessing 8200 would send somebody to a room that is not there, and the
    // host who pasted the link would never know why nobody arrived.
    it("rejects a link with no port rather than assuming the usual one", () => {
      expect(parseDeepLink("coilbox://room?address=192.168.1.45").kind).toBe(
        "invalid",
      );
    });

    it("rejects a port no socket could be listening on", () => {
      expect(
        parseDeepLink("coilbox://room?address=192.168.1.45&port=99999").kind,
      ).toBe("invalid");
      expect(
        parseDeepLink("coilbox://room?address=192.168.1.45&port=0").kind,
      ).toBe("invalid");
      expect(
        parseDeepLink("coilbox://room?address=192.168.1.45&port=eight").kind,
      ).toBe("invalid");
    });

    it("rejects an address with a path on it", () => {
      expect(
        parseDeepLink("coilbox://room?address=evil.com%2Fpath&port=8200").kind,
      ).toBe("invalid");
    });

    // A room link is written by whoever sent it (issue #3409), so its address
    // goes through the same normaliser a join link's does, and the dialog shows
    // that form, never the text of the link.
    describe("a hostile link", () => {
      const room = (address: string, port = "8200") =>
        parseDeepLink(
          `coilbox://room?address=${encodeURIComponent(address)}&port=${encodeURIComponent(port)}`,
        );

      it("rejects an address that names two hosts", () => {
        for (const raw of [
          "known@evil.example",
          "known:pw@evil.example",
          "evil.example#known.example",
          "evil.example?x=1",
          "evil.example\\known.example",
          "evil.example:9000",
          "lobby.еxample.com",
          "lobbу.example.com",
          "evil.example\u{202e}",
          "evil.example\u{200b}",
          "evil%2eexample",
          "evil.example\nknown.example",
          "..",
          ".",
          "-evil.example",
          "[evil.example]",
          "[::1",
          "[::1]x",
          "my_pc.local",
        ]) {
          expect(room(raw).kind, JSON.stringify(raw)).toBe("invalid");
        }
      });

      it("writes the address in the one form a join link's is written in", () => {
        expect(room("Tom-Laptop.LOCAL")).toMatchObject({
          address: "tom-laptop.local",
        });
        expect(room("example.com.")).toMatchObject({ address: "example.com" });
        expect(room("xn--bcher-kva.example")).toMatchObject({
          address: "xn--bcher-kva.example",
        });
      });

      it("writes every spelling of an IPv4 address as four decimal numbers", () => {
        for (const [raw, written] of [
          ["192.168.1.45", "192.168.1.45"],
          ["0xc0.0xa8.0x01.0x2d", "192.168.1.45"],
          ["0300.0250.01.055", "192.168.1.45"],
          ["3232235821", "192.168.1.45"],
          ["192.168.301", "192.168.1.45"],
          ["127.1", "127.0.0.1"],
          ["2130706433", "127.0.0.1"],
          ["0x7f.1", "127.0.0.1"],
        ]) {
          expect(room(raw), raw).toMatchObject({ address: written });
        }
      });

      it("takes IPv6 in brackets, and without them because the port is its own field", () => {
        expect(room("[::1]")).toMatchObject({ address: "[::1]", port: 8200 });
        expect(room("[2001:DB8:0:0:0:0:0:1]")).toMatchObject({
          address: "[2001:db8::1]",
        });
        expect(room("::1")).toMatchObject({ address: "[::1]", port: 8200 });
        expect(room("2001:DB8::1")).toMatchObject({
          address: "[2001:db8::1]",
        });
      });

      it("rejects an IPv6 address that is not one", () => {
        for (const raw of ["[::1::2]", "1:2:3:4:5:6:7:8:9", ":::", "[:::]"]) {
          expect(room(raw).kind, raw).toBe("invalid");
        }
      });

      it("rejects a port that is not a number in range", () => {
        for (const raw of [
          "0",
          "65536",
          "99999999999999999999",
          "-1",
          "+1",
          "8200abc",
          "abc",
          "0x10",
          "1e3",
          "8200.0",
          "82 00",
          "８２００",
        ]) {
          expect(room("192.168.1.45", raw).kind, raw).toBe("invalid");
        }
      });

      it("writes a port one way", () => {
        expect(room("192.168.1.45", "08200")).toMatchObject({ port: 8200 });
        expect(room("192.168.1.45", "65535")).toMatchObject({ port: 65535 });
        expect(room("192.168.1.45", "1")).toMatchObject({ port: 1 });
      });

      it("reads the first address when a link repeats the field", () => {
        expect(
          parseDeepLink(
            "coilbox://room?address=192.168.1.45&address=evil.example&port=8200",
          ),
        ).toMatchObject({ address: "192.168.1.45" });
      });

      it("carries nothing a link adds beyond the two fields", () => {
        expect(
          parseDeepLink(
            "coilbox://room?address=192.168.1.45&port=8200&password=x&name=Official",
          ),
        ).toEqual({ kind: "room", address: "192.168.1.45", port: 8200 });
      });

      it("says why in plain words", () => {
        expect(room("known@evil.example")).toEqual({
          kind: "invalid",
          reason: "This room link's address is not an address.",
        });
      });
    });
  });

  describe("join", () => {
    const join = (query: string) => parseDeepLink(`coilbox://join?${query}`);
    const server = encodeURIComponent("lobby.example.com:8200");

    it("parses a valid join link", () => {
      expect(join(`server=${server}&battle=42`)).toEqual({
        kind: "join",
        server: "lobby.example.com:8200",
        battle: "42",
      });
    });

    it("carries an optional password", () => {
      expect(join(`server=${server}&battle=42&password=secret`)).toEqual({
        kind: "join",
        server: "lobby.example.com:8200",
        battle: "42",
        password: "secret",
      });
    });

    it("rejects a join with no server", () => {
      expect(parseDeepLink("coilbox://join?battle=42").kind).toBe("invalid");
    });

    it("rejects a join with no battle", () => {
      expect(join(`server=${server}`).kind).toBe("invalid");
    });

    // The link is written by whoever sent it (issue #3382). Everything below
    // is a link that must be refused here, before anything is offered.
    describe("a hostile link", () => {
      it("hands back the server in the one form it is compared and shown in", () => {
        expect(
          join(
            `server=${encodeURIComponent("Lobby.EXAMPLE.com.:08200")}&battle=42`,
          ),
        ).toMatchObject({ server: "lobby.example.com:8200" });
      });

      it("rejects a server with no port rather than assuming one", () => {
        expect(join("server=lobby.example.com&battle=42").kind).toBe("invalid");
      });

      it("rejects a server that names two hosts", () => {
        for (const raw of [
          "lobby.example.com@evil.example:8200",
          "evil.example:8200/lobby.example.com",
          "lobby.example.com:8200#evil.example",
          "lobby.еxample.com:8200",
          "lobby.example.com:8200 evil.example:8200",
        ]) {
          expect(
            join(`server=${encodeURIComponent(raw)}&battle=42`).kind,
            raw,
          ).toBe("invalid");
        }
      });

      it("reads the first server when a link repeats the field", () => {
        expect(
          join(
            `server=${server}&server=${encodeURIComponent("evil.example:8200")}&battle=42`,
          ),
        ).toMatchObject({ server: "lobby.example.com:8200" });
      });

      it("takes a battle that is a number and nothing else", () => {
        for (const raw of [
          "42 1",
          "42\nLOGIN x",
          "4a",
          "-1",
          "4.2",
          "0x10",
          "1e3",
          "<b>42</b>",
          // One past what the join command's battle id holds.
          "4294967296",
          "99999999999",
        ]) {
          expect(
            join(`server=${server}&battle=${encodeURIComponent(raw)}`).kind,
            JSON.stringify(raw),
          ).toBe("invalid");
        }
      });

      it("writes a battle number one way", () => {
        expect(join(`server=${server}&battle=0042`)).toMatchObject({
          battle: "42",
        });
        expect(join(`server=${server}&battle=4294967295`)).toMatchObject({
          battle: "4294967295",
        });
      });

      // The link does not know which protocol its server speaks, and must not
      // be the one to say. It is checked for size here, and for what the saved
      // server's protocol allows when the join is made (issue #3524).
      it("rejects a password longer than a field may be", () => {
        expect(
          join(
            `server=${server}&battle=42&password=${"x".repeat(MAX_FIELD_LENGTH + 1)}`,
          ).kind,
        ).toBe("invalid");
      });

      it("carries a password the TASServer rule would refuse, for the join to judge", () => {
        for (const raw of ["two words", "pässword", " secret "]) {
          expect(
            join(
              `server=${server}&battle=42&password=${encodeURIComponent(raw)}`,
            ),
            JSON.stringify(raw),
          ).toMatchObject({ kind: "join", password: raw });
        }
      });

      it("reads an empty password as none", () => {
        expect(join(`server=${server}&battle=42&password=`)).toEqual({
          kind: "join",
          server: "lobby.example.com:8200",
          battle: "42",
        });
      });

      it("carries nothing a link adds beyond the three fields", () => {
        expect(
          join(`server=${server}&battle=42&tls=0&account=bob&name=Official`),
        ).toEqual({
          kind: "join",
          server: "lobby.example.com:8200",
          battle: "42",
        });
      });
    });
  });

  describe("import", () => {
    it("parses an inline code", () => {
      expect(parseDeepLink("coilbox://import?code=abc123")).toEqual({
        kind: "import",
        source: { type: "code", code: "abc123" },
      });
    });

    it("parses an https fetch url", () => {
      const r = parseDeepLink(
        "coilbox://import?url=https%3A%2F%2Fexample.com%2Fp.json",
      );
      expect(r).toEqual({
        kind: "import",
        source: { type: "url", url: "https://example.com/p.json" },
      });
    });

    it("rejects a non-https fetch url", () => {
      const r = parseDeepLink(
        "coilbox://import?url=http%3A%2F%2Fexample.com%2Fp.json",
      );
      expect(r.kind).toBe("invalid");
    });

    it("rejects both a code and a url", () => {
      const r = parseDeepLink("coilbox://import?code=a&url=https://x.test/p");
      expect(r.kind).toBe("invalid");
    });

    it("rejects an import with no payload", () => {
      expect(parseDeepLink("coilbox://import").kind).toBe("invalid");
    });

    it("rejects a code one character over the link limit", () => {
      const big = "a".repeat(MAX_LINK_CODE_LENGTH + 1);
      const r = parseDeepLink(`coilbox://import?code=${big}`);
      expect(r.kind).toBe("invalid");
    });

    it("rejects a link over the limit whose decoded code is within it", () => {
      // A quote is `%22` in a link, so the code is a third the link's length.
      const encoded = "%22".repeat(Math.floor(MAX_LINK_CODE_LENGTH / 3) + 1);
      const link = `${IMPORT_CODE_LINK_PREFIX}${encoded}`;
      expect(link.length).toBeGreaterThan(MAX_LINK_LENGTH);
      expect(parseDeepLink(link).kind).toBe("invalid");
    });

    it("accepts a code at the link limit", () => {
      const code = "a".repeat(MAX_LINK_CODE_LENGTH);
      const r = parseDeepLink(`coilbox://import?code=${code}`);
      expect(r).toEqual({ kind: "import", source: { type: "code", code } });
    });

    it("fits the smallest documented command line limit", () => {
      // Windows: 32,767 less the null, a 260 character path and 5 quoting
      // characters. Linux allows 131,071 so Windows decides.
      expect(MAX_LINK_LENGTH).toBe(32_767 - 1 - 260 - 5);
      expect(MAX_LINK_CODE_LENGTH).toBe(MAX_LINK_LENGTH - 22);
      expect(IMPORT_CODE_LINK_PREFIX.length).toBe(22);
      const link = `${IMPORT_CODE_LINK_PREFIX}${"a".repeat(MAX_LINK_CODE_LENGTH)}`;
      expect(link.length).toBe(MAX_LINK_LENGTH);
    });

    it("leaves the paste limit where it was", () => {
      expect(MAX_CODE_LENGTH).toBe(128 * 1024);
      expect(MAX_LINK_CODE_LENGTH).toBeLessThan(MAX_CODE_LENGTH);
    });
  });

  describe("open", () => {
    describe("a replay by game id (issue #5509)", () => {
      const game = "0123456789abcdef0123456789abcdef";

      it("reads the game id, in either case", () => {
        for (const written of [game, game.toUpperCase()]) {
          expect(
            parseDeepLink(`coilbox://open?screen=replay&game=${written}`),
          ).toEqual({ kind: "replayGame", gameId: game });
        }
      });

      it.each([
        "",
        game.slice(1),
        `${game}0`,
        game.replace("0", "g"),
        "..%2F..%2Fetc",
      ])("refuses %j", (written) => {
        expect(
          parseDeepLink(`coilbox://open?screen=replay&game=${written}&id=x`)
            .kind,
        ).toBe("invalid");
      });
    });

    it("parses a screen that needs an id", () => {
      expect(
        parseDeepLink("coilbox://open?screen=map&id=Comet%20Catcher"),
      ).toEqual({ kind: "open", screen: "map", id: "Comet Catcher" });
    });

    it("parses a screen that needs no id", () => {
      expect(parseDeepLink("coilbox://open?screen=conquest")).toEqual({
        kind: "open",
        screen: "conquest",
      });
    });

    it("rejects a screen that needs an id but has none", () => {
      expect(parseDeepLink("coilbox://open?screen=map").kind).toBe("invalid");
    });

    it("rejects an unknown screen", () => {
      expect(parseDeepLink("coilbox://open?screen=settings").kind).toBe(
        "invalid",
      );
    });

    it("rejects an open with no screen", () => {
      expect(parseDeepLink("coilbox://open").kind).toBe("invalid");
    });

    // Issue #3409. The screen is a name on a list, and a name that an object
    // inherits is not on it.
    it("rejects a screen name every object has", () => {
      for (const raw of [
        "constructor",
        "toString",
        "hasOwnProperty",
        "__proto__",
        "valueOf",
      ]) {
        expect(parseDeepLink(`coilbox://open?screen=${raw}`).kind, raw).toBe(
          "invalid",
        );
        expect(
          parseDeepLink(`coilbox://open?screen=${raw}&id=x`).kind,
          raw,
        ).toBe("invalid");
      }
    });

    it("rejects a screen spelled in capitals rather than guessing", () => {
      expect(parseDeepLink("coilbox://open?screen=Conquest").kind).toBe(
        "invalid",
      );
    });

    it("rejects an id that is a way up a path rather than a name", () => {
      for (const raw of [".", ".."]) {
        expect(
          parseDeepLink(`coilbox://open?screen=map&id=${raw}`).kind,
          raw,
        ).toBe("invalid");
      }
    });

    it("rejects an id with characters that are not shown or that reorder what is", () => {
      for (const raw of [
        "line\nbreak",
        "tab\there",
        "nul\u0000",
        "\u{202e}Catcher Comet",
        "zero\u{200b}width",
        "b\u{feff}om",
      ]) {
        expect(
          parseDeepLink(
            `coilbox://open?screen=map&id=${encodeURIComponent(raw)}`,
          ).kind,
          JSON.stringify(raw),
        ).toBe("invalid");
      }
    });

    it("keeps a name in any script, because maps are named in all of them", () => {
      expect(
        parseDeepLink(
          `coilbox://open?screen=map&id=${encodeURIComponent("Ünïcode Карта 地図")}`,
        ),
      ).toMatchObject({ id: "Ünïcode Карта 地図" });
    });

    it("rejects an id longer than a field may be", () => {
      expect(
        parseDeepLink(
          `coilbox://open?screen=map&id=${"x".repeat(MAX_FIELD_LENGTH + 1)}`,
        ).kind,
      ).toBe("invalid");
    });

    it("carries no id for a screen that takes none", () => {
      expect(parseDeepLink("coilbox://open?screen=chat&id=anything")).toEqual({
        kind: "open",
        screen: "chat",
      });
    });
  });
});

describe("openScreenRoute", () => {
  it("fills the id for an id-bearing screen", () => {
    expect(openScreenRoute({ screen: "replay", id: "game 1" })).toBe(
      "/play/replays/game%201",
    );
  });

  it("returns the static route for an idless screen", () => {
    expect(openScreenRoute({ screen: "battles" })).toBe("/battles");
  });

  // Issue #6365. Conquest and Warpath are filters on Operations now, and the
  // two names are still read.
  it("opens Operations for screen=operations, with a filter for conquest and warpath", () => {
    const route = (screen: string) => {
      const parsed = parseDeepLink(`coilbox://open?screen=${screen}`);
      if (parsed.kind !== "open")
        throw new Error(`not an open link: ${screen}`);
      return openScreenRoute(parsed);
    };
    expect(route("operations")).toBe("/operations");
    expect(route("conquest")).toBe("/operations?mode=conquest");
    expect(route("warpath")).toBe("/operations?mode=warpath");
  });
});

describe("battlePasswordProblem", () => {
  it("takes no password, and an ordinary one, whatever space is at the edges", () => {
    expect(battlePasswordProblem("")).toBeNull();
    expect(battlePasswordProblem("   ")).toBeNull();
    expect(battlePasswordProblem("  s3cret!  ")).toBeNull();
  });

  it("refuses a space inside the password and a character outside the basic keyboard", () => {
    expect(battlePasswordProblem("let me in")).toBe(battlePasswordRefusal());
    expect(battlePasswordProblem("pässword")).toBe(battlePasswordRefusal());
  });
});

describe("battlePasswordProblem in another language", () => {
  afterEach(() => {
    i18n.loadAndActivate({ locale: "en", messages: {} });
  });

  it("refuses in the language the app is in", () => {
    i18n.loadAndActivate({
      locale: "de",
      messages: {
        [msg`Coilbox cannot send this password. A battle password cannot contain a space, and only letters, numbers and punctuation from the basic keyboard are allowed.`
          .id]: "Fixture refusal",
      },
    });
    expect(battlePasswordProblem("let me in")).toBe("Fixture refusal");
  });
});

describe("battleKeyFor", () => {
  it("sends nothing for no password on any protocol", () => {
    for (const protocol of ["tasserver", "zerok", "tachyon"] as const) {
      expect(battleKeyFor(protocol, "")).toBe("");
    }
  });

  it("keeps the TASServer rule for TASServer and Tachyon", () => {
    for (const protocol of ["tasserver", "tachyon"] as const) {
      expect(battleKeyFor(protocol, "s3cret!")).toBe("s3cret!");
      expect(battleKeyFor(protocol, "let me in")).toBeNull();
      expect(battleKeyFor(protocol, "pässword")).toBeNull();
      expect(battleKeyFor(protocol, " s3cret ")).toBeNull();
      expect(battleKeyFor(protocol, "a\nb")).toBeNull();
    }
  });

  it("refuses no character for Zero-K and trims the outer spaces as the host form does", () => {
    expect(battleKeyFor("zerok", "my pass")).toBe("my pass");
    expect(battleKeyFor("zerok", "pässword")).toBe("pässword");
    expect(battleKeyFor("zerok", 'say "hi"')).toBe('say "hi"');
    expect(battleKeyFor("zerok", "  my pass  ")).toBe("my pass");
    expect(battleKeyFor("zerok", "   ")).toBe("");
  });
});

describe("battlePasswordProblem on Zero-K", () => {
  it("has none for a password the TASServer rule refuses", () => {
    expect(battlePasswordProblem("let me in", "zerok")).toBeNull();
    expect(battlePasswordProblem("let me in", "tasserver")).toBe(
      battlePasswordRefusal(),
    );
  });
});
