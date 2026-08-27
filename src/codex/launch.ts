import { extname } from "node:path";

export interface CodexLaunchCommand {
  readonly command: string;
  readonly args: readonly string[];
}

export function codexLaunchCommand(
  realCodex: string,
  args: readonly string[],
): CodexLaunchCommand {
  // The pinned Codex entrypoint is JavaScript with a `#!/usr/bin/env node`
  // shebang. Spawning it directly lets PATH choose an unavailable or
  // unsigned Node, so invoke script entrypoints with our own runtime.
  if (process.platform !== "win32" && [".cjs", ".js", ".mjs"].includes(extname(realCodex).toLowerCase())) {
    return { command: process.execPath, args: [realCodex, ...args] };
  }
  return { command: realCodex, args: [...args] };
}
