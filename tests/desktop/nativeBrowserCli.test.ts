import { describe, expect, it } from "vitest";
import {
  nativeBrowserCodexPath,
  nativeDesktopCodexPath,
  preserveNativeBrowserCliPath,
} from "../../src/desktop/nativeBrowserCli.js";
import type { RpcRequest } from "../../src/protocol/envelopes.js";

const customCli = "/Users/example/.ccodex/bin/codex";
const nativeCli = "/Applications/ChatGPT.app/Contents/Resources/codex";

function browserRequest(method = "thread/start"): RpcRequest {
  return {
    id: "browser-thread",
    method,
    params: {
      model: "claude:sonnet",
      config: {
        unrelated: "preserved",
        "mcp_servers.node_repl": {
          command: "/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node",
          args: ["--interactive"],
          env: {
            CODEX_CLI_PATH: customCli,
            NODE_REPL_TRUSTED_BROWSER_CLIENT_SHA256S: "trusted-hash",
            OTHER_ENV: "preserved",
          },
        },
      },
    },
  };
}

function configWriteRequest(method: "config/value/write" | "config/batchWrite"): RpcRequest {
  const nodeRepl = (browserRequest().params as { config: Record<string, unknown> })
    .config["mcp_servers.node_repl"];
  return {
    id: `browser-config-${method}`,
    method,
    params: method === "config/value/write"
      ? { keyPath: "mcp_servers.node_repl", value: nodeRepl, mergeStrategy: "replace" }
      : { edits: [{ keyPath: "mcp_servers.node_repl", value: nodeRepl, mergeStrategy: "replace" }] },
  };
}

describe("native Desktop Browser CLI routing", () => {
  it("derives the signed Codex binary next to the Desktop app resources", () => {
    expect(nativeDesktopCodexPath(
      "/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node",
      (path) => path === nativeCli,
    )).toBe(nativeCli);
  });

  it("resolves the native CLI only for the trusted Browser child environment", () => {
    const trusted = {
      NODE_REPL_TRUSTED_BROWSER_CLIENT_SHA256S: "trusted-hash",
      NODE_REPL_NODE_PATH: "/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node",
      CODEX_CLI_PATH: customCli,
    };

    expect(nativeBrowserCodexPath(trusted, (path) => path === nativeCli)).toBe(nativeCli);
    expect(nativeBrowserCodexPath({ ...trusted, NODE_REPL_TRUSTED_BROWSER_CLIENT_SHA256S: "" },
      (path) => path === nativeCli)).toBeUndefined();
    expect(nativeBrowserCodexPath({ ...trusted, NODE_REPL_NODE_PATH: undefined },
      (path) => path === nativeCli)).toBeUndefined();
  });

  it.each(["thread/start", "thread/resume", "thread/fork"])(
    "rewrites only the Browser node_repl CLI for %s",
    (method) => {
      const request = browserRequest(method);
      const result = preserveNativeBrowserCliPath(request, () => nativeCli) as RpcRequest;
      const params = result.params as Record<string, unknown>;
      const config = params.config as Record<string, unknown>;
      const nodeRepl = config["mcp_servers.node_repl"] as Record<string, unknown>;
      const environment = nodeRepl.env as Record<string, unknown>;

      expect(result).not.toBe(request);
      expect(environment).toEqual({
        CODEX_CLI_PATH: nativeCli,
        NODE_REPL_TRUSTED_BROWSER_CLIENT_SHA256S: "trusted-hash",
        OTHER_ENV: "preserved",
      });
      expect(config.unrelated).toBe("preserved");
      expect((request.params as { config: Record<string, { env: Record<string, string> }> })
        .config["mcp_servers.node_repl"]?.env.CODEX_CLI_PATH).toBe(customCli);
    },
  );

  it("leaves ordinary MCP node_repl configuration untouched", () => {
    const request = browserRequest();
    const params = request.params as { config: Record<string, { env: Record<string, string> }> };
    delete params.config["mcp_servers.node_repl"]?.env.NODE_REPL_TRUSTED_BROWSER_CLIENT_SHA256S;

    expect(preserveNativeBrowserCliPath(request, () => nativeCli)).toBe(request);
  });

  it("leaves unrelated RPC methods untouched", () => {
    const request = browserRequest("turn/start");
    expect(preserveNativeBrowserCliPath(request, () => nativeCli)).toBe(request);
  });

  it("leaves the request untouched when a native Desktop CLI cannot be resolved", () => {
    const request = browserRequest();
    expect(preserveNativeBrowserCliPath(request, () => undefined)).toBe(request);
  });

  it.each(["config/value/write", "config/batchWrite"] as const)(
    "rewrites Browser node_repl config writes for %s",
    (method) => {
      const request = configWriteRequest(method);
      const result = preserveNativeBrowserCliPath(request, () => nativeCli) as RpcRequest;
      const params = result.params as Record<string, unknown>;
      const nodeRepl = method === "config/value/write"
        ? params.value as Record<string, unknown>
        : (params.edits as Array<Record<string, unknown>>)[0]!.value as Record<string, unknown>;

      expect(result).not.toBe(request);
      expect((nodeRepl.env as Record<string, unknown>).CODEX_CLI_PATH).toBe(nativeCli);
    },
  );

  it("rewrites only the Browser node_repl edit in a config batch", () => {
    const request = configWriteRequest("config/batchWrite");
    const params = request.params as { edits: Array<Record<string, unknown>> };
    params.edits.push({ keyPath: "shell_environment_policy.set.CODEX_CLI_PATH", value: customCli, mergeStrategy: "replace" });

    const result = preserveNativeBrowserCliPath(request, () => nativeCli) as RpcRequest;
    const edits = (result.params as { edits: Array<Record<string, unknown>> }).edits;

    expect(edits[0]!.value).not.toBe(params.edits[0]!.value);
    expect(edits[1]!.value).toBe(customCli);
  });
});
