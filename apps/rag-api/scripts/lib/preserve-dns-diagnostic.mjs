/**
 * If a DNS probe failed with ENOTFOUND on every host, keep a prior passed
 * diagnostic instead of clobbering (sandbox false negative).
 */

/**
 * @param {{ allDnsOk: boolean, results: Array<{ code?: string }> }} probe
 * @param {{ allDnsOk?: boolean } | null | undefined} previous
 * @returns {{ preserve: true, reason: string } | { preserve: false }}
 */
export function shouldPreserveDnsDiagnostic(probe, previous) {
  if (probe.allDnsOk) return { preserve: false };
  const allEnotfound =
    Array.isArray(probe.results) &&
    probe.results.length > 0 &&
    probe.results.every((r) => r.code === 'ENOTFOUND');
  if (!allEnotfound) return { preserve: false };
  if (previous && previous.allDnsOk === true) {
    return { preserve: true, reason: 'all_enotfound_keep_prior_pass' };
  }
  return { preserve: false };
}
