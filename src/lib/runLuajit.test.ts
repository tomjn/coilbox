import { describe, expect, it } from "vitest";

import { runLuajit } from "./runLuajit";

describe("runLuajit", () => {
  it("returns what luajit wrote, and its status", () => {
    const run = runLuajit(
      [
        "-e",
        "io.write(io.read('*a'):rep(3000)) io.stderr:write('no') os.exit(3)",
      ],
      "step\n",
    );
    expect(run).toEqual({
      status: 3,
      stdout: "step\n".repeat(3000),
      stderr: "no",
    });
  });

  // Only a file can be sought in. Bun can lose the end of a pipe (#6219).
  it("gives luajit files to write to, not pipes", () => {
    const run = runLuajit(
      ["-e", "assert(io.stdout:seek('cur')) assert(io.stderr:seek('cur'))"],
      "",
    );
    expect(run).toEqual({ status: 0, stdout: "", stderr: "" });
  });

  it("throws when luajit is killed part way", () => {
    expect(() =>
      runLuajit(["-e", "print('step') os.execute('kill -9 $PPID')"], ""),
    ).toThrow("luajit was stopped by SIGKILL");
  });
});
