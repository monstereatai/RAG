import assert from 'node:assert/strict';
import { shouldPreserveDnsDiagnostic } from './preserve-dns-diagnostic.mjs';

const enotfound = [
  { hostname: 'a', code: 'ENOTFOUND' },
  { hostname: 'b', code: 'ENOTFOUND' },
];

assert.deepEqual(
  shouldPreserveDnsDiagnostic({ allDnsOk: true, results: enotfound }, null),
  { preserve: false },
);

assert.deepEqual(
  shouldPreserveDnsDiagnostic(
    { allDnsOk: false, results: enotfound },
    { allDnsOk: true },
  ),
  { preserve: true, reason: 'all_enotfound_keep_prior_pass' },
);

assert.deepEqual(
  shouldPreserveDnsDiagnostic(
    { allDnsOk: false, results: enotfound },
    { allDnsOk: false },
  ),
  { preserve: false },
);

assert.deepEqual(
  shouldPreserveDnsDiagnostic(
    {
      allDnsOk: false,
      results: [{ hostname: 'a', code: 'ETIMEOUT' }],
    },
    { allDnsOk: true },
  ),
  { preserve: false },
);

console.log('preserve-dns-diagnostic.test.mjs ok');
