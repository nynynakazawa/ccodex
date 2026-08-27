import { describe, expect, it } from "vitest";
import { codexLaunchCommand } from "../../src/codex/stockProcess.js";

describe("stock Codex launch", () => {
  it("invokes JavaScript entrypoints with the current runtime", () => {
    const launch = codexLaunchCommand("/tmp/codex.js", ["app-server", "--listen"]);

    if (process.platform === "win32") {
      expect(launch).toEqual({ command: "/tmp/codex.js", args: ["app-server", "--listen"] });
    } else {
      expect(launch).toEqual({ command: process.execPath, args: ["/tmp/codex.js", "app-server", "--listen"] });
    }
  });

  it("leaves native Codex executables unchanged", () => {
    expect(codexLaunchCommand("/tmp/codex", ["app-server"])).toEqual({
      command: "/tmp/codex",
      args: ["app-server"],
    });
  });
});
