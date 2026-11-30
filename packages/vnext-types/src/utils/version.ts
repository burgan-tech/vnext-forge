/**
 * Lenient `major.minor.patch` parse. Ignores a leading `v`, a pre-release or
 * build suffix (`0.0.55-local.1`, `1.0.0+abc`) and any fourth component
 * (`0.0.99.0` — .NET assembly versions).
 */
export function parseVersion(version: string): { major: number; minor: number; patch: number } {
  const core = version.trim().replace(/^v/i, '').split(/[-+]/)[0];
  const parts = core.split('.').map(Number);
  return { major: parts[0] || 0, minor: parts[1] || 0, patch: parts[2] || 0 };
}

export function compareVersions(a: string, b: string): number {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  if (va.major !== vb.major) return va.major - vb.major;
  if (va.minor !== vb.minor) return va.minor - vb.minor;
  return va.patch - vb.patch;
}

/** First runtime release carrying the 0.0.99 read surfaces (labels, targets, correlation tree, metrics, executionType). */
export const RUNTIME_0_0_99 = '0.0.99';

/** First runtime release carrying `x-storage` files and the built-in `file` function. */
export const RUNTIME_0_0_100 = '0.0.100';
/**
 * AI Agent state, sys-agents, Mcp task, `functions/agent-runs`, agent dry-run
 * (vnext#1105, milestone v0.0.107). A local runtime build reports its
 * `common.props` version, so it passes this gate only once that reads 0.0.107;
 * an unknown version still tries the surface and treats a 404 as "not available".
 */
export const RUNTIME_AI_AGENT = '0.0.107';

/**
 * Runtime 0.0.107 (vnext#1343): the reserved `cancel` is admitted on a Faulted
 * instance (it resolves the incidents and closes the instance).
 */
export const RUNTIME_0_0_107 = '0.0.107';

/**
 * True when a reported runtime version is at least `minimum`. Returns
 * `undefined` when the version is unknown or unparseable, so callers can
 * pick a "try the new surface, fall back on 404" path instead of guessing.
 */
export function runtimeAtLeast(version: string | null | undefined, minimum: string): boolean | undefined {
  if (!version || !/\d+\.\d+/.test(version)) return undefined;
  return compareVersions(version, minimum) >= 0;
}
