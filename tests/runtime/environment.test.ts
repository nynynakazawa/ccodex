import { describe, expect, it } from "vitest";
import { ccodexChildEnvironment } from "../../src/runtime/environment.js";

describe("CCodex child environment", () => {
  it("removes only the shell recursion marker and does not mutate the source", () => {
    const source = {
      CCODEX_SHIM_ACTIVE: "1",
      CODEX_CLI_PATH: "/Users/example/.ccodex/bin/codex",
      CCODEX_HOME: "/Users/example/.ccodex",
    };

    const child = ccodexChildEnvironment(source);

    expect(child.CCODEX_SHIM_ACTIVE).toBeUndefined();
    expect(child).toMatchObject({
      CODEX_CLI_PATH: source.CODEX_CLI_PATH,
      CCODEX_HOME: source.CCODEX_HOME,
    });
    expect(source.CCODEX_SHIM_ACTIVE).toBe("1");
  });
});
