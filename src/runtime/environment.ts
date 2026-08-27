/**
 * Build an environment for a child started by CCodex.
 *
 * CCODEX_SHIM_ACTIVE only protects the shell shim from recursively invoking
 * itself. It must not become part of the runtime environment of the gateway,
 * provider, or stock Codex children.
 */
export function ccodexChildEnvironment(
  source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const environment = { ...source };
  delete environment.CCODEX_SHIM_ACTIVE;
  return environment;
}
