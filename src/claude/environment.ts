import { ccodexChildEnvironment } from "../runtime/environment.js";

export function claudeEnvironment(
  source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  return ccodexChildEnvironment(source);
}
