import { existsSync } from "node:fs";
import { dirname, join, parse } from "node:path";
import type { RpcMessage, RpcRequest } from "../protocol/envelopes.js";

const NATIVE_BROWSER_METHODS = new Set(["thread/start", "thread/resume", "thread/fork"]);
const CONFIG_WRITE_METHODS = new Set(["config/value/write", "config/batchWrite"]);
const NODE_REPL_CONFIG_KEY = "mcp_servers.node_repl";
const TRUSTED_BROWSER_HASHES_KEY = "NODE_REPL_TRUSTED_BROWSER_CLIENT_SHA256S";
const NODE_REPL_NODE_PATH_KEY = "NODE_REPL_NODE_PATH";
const CODEX_CLI_PATH_KEY = "CODEX_CLI_PATH";

type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as JsonObject
    : undefined;
}

export function nativeDesktopCodexPath(
  nodeReplCommand: unknown,
  pathExists: (path: string) => boolean = existsSync,
): string | undefined {
  if (typeof nodeReplCommand !== "string" || nodeReplCommand.length === 0) return undefined;

  const root = parse(nodeReplCommand).root;
  let directory = dirname(nodeReplCommand);
  while (directory !== root && directory !== ".") {
    if (directory.endsWith(".app/Contents/Resources")) {
      const candidate = join(directory, "codex");
      return pathExists(candidate) ? candidate : undefined;
    }
    directory = dirname(directory);
  }
  return undefined;
}

/**
 * Resolve the signed Codex binary for a CLI child launched by the Desktop
 * Browser's trusted node_repl environment. The Desktop app keeps its CCodex
 * override in the parent environment so Claude models remain available; this
 * boundary prevents that override from leaking into the Browser child.
 */
export function nativeBrowserCodexPath(
  source: NodeJS.ProcessEnv = process.env,
  pathExists: (path: string) => boolean = existsSync,
): string | undefined {
  if (typeof source[TRUSTED_BROWSER_HASHES_KEY] !== "string"
    || source[TRUSTED_BROWSER_HASHES_KEY].length === 0) return undefined;
  return nativeDesktopCodexPath(source[NODE_REPL_NODE_PATH_KEY], pathExists);
}

export function preserveNativeBrowserCliPath(
  request: RpcMessage,
  resolveNativePath: (command: unknown) => string | undefined = nativeDesktopCodexPath,
): RpcMessage {
  if (!("method" in request) || !("id" in request)) {
    return request;
  }

  const params = object(request.params);
  if (!params) return request;

  if (NATIVE_BROWSER_METHODS.has(request.method)) {
    const config = object(params.config);
    const rewrittenConfig = rewriteNodeReplConfig(config, resolveNativePath);
    if (rewrittenConfig === config) return request;

    return {
      ...(request as RpcRequest),
      params: { ...params, config: rewrittenConfig },
    };
  }

  if (CONFIG_WRITE_METHODS.has(request.method)) {
    const rewrittenParams = rewriteConfigWrite(params, resolveNativePath);
    if (rewrittenParams === params) return request;

    return { ...(request as RpcRequest), params: rewrittenParams };
  }

  return request;
}

function rewriteNodeReplConfig(
  config: JsonObject | undefined,
  resolveNativePath: (command: unknown) => string | undefined,
): JsonObject | undefined {
  if (!config) return config;
  const nodeRepl = object(config[NODE_REPL_CONFIG_KEY]);
  const rewrittenNodeRepl = rewriteNodeRepl(nodeRepl, resolveNativePath);
  if (rewrittenNodeRepl === nodeRepl) return config;

  return {
    ...config,
    [NODE_REPL_CONFIG_KEY]: rewrittenNodeRepl,
  };
}

function rewriteNodeRepl(
  nodeRepl: JsonObject | undefined,
  resolveNativePath: (command: unknown) => string | undefined,
): JsonObject | undefined {
  if (!nodeRepl) return nodeRepl;
  const environment = object(nodeRepl.env);
  if (!environment || typeof environment[TRUSTED_BROWSER_HASHES_KEY] !== "string") return nodeRepl;
  if (typeof environment[CODEX_CLI_PATH_KEY] !== "string") return nodeRepl;

  const nativePath = resolveNativePath(nodeRepl.command);
  if (!nativePath || nativePath === environment[CODEX_CLI_PATH_KEY]) return nodeRepl;

  return {
    ...nodeRepl,
    env: {
      ...environment,
      [CODEX_CLI_PATH_KEY]: nativePath,
    },
  };
}

function rewriteConfigWrite(
  params: JsonObject,
  resolveNativePath: (command: unknown) => string | undefined,
): JsonObject {
  if (params.keyPath === NODE_REPL_CONFIG_KEY) {
    const nodeRepl = object(params.value);
    if (!nodeRepl) return params;
    const rewritten = rewriteNodeRepl(nodeRepl, resolveNativePath);
    return rewritten === nodeRepl ? params : { ...params, value: rewritten };
  }

  if (params.keyPath !== undefined || !Array.isArray(params.edits)) return params;
  let changed = false;
  const edits = params.edits.map((edit) => {
    const entry = object(edit);
    if (entry?.keyPath !== NODE_REPL_CONFIG_KEY) return edit;
    const rewritten = rewriteNodeRepl(object(entry.value), resolveNativePath);
    if (rewritten === entry.value) return edit;
    changed = true;
    return { ...entry, value: rewritten };
  });
  return changed ? { ...params, edits } : params;
}
