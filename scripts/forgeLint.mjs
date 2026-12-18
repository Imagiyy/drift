#!/usr/bin/env node
/**
 * Run `forge lint` and fail on real problems.
 *
 * Forge returns a non-zero exit code when the only finding is a pending
 * major-version approval (for example MAJOR_VERSION_RULE after a scope change).
 * That approval is expected before a deliberate major deploy, so allow it here
 * while still failing on any lint error or warning.
 */
import { spawnSync } from 'node:child_process';

const res = spawnSync('forge', ['lint', '--non-interactive'], { encoding: 'utf8' });
const output = `${res.stdout ?? ''}${res.stderr ?? ''}`;
if (output) process.stdout.write(output);

if (res.error) {
  console.error(`forge lint could not run: ${res.error.message}`);
  process.exit(1);
}

const zeroErrors = /\b0 errors\b/.test(output);
const zeroWarnings = /\b0 warnings\b/.test(output);
const approvalOnly = zeroErrors && zeroWarnings && /approval/i.test(output);

if (res.status === 0 || approvalOnly) {
  if (approvalOnly) {
    console.log('forge lint: only a major-version approval is pending (deploy with --approve MAJOR_VERSION_RULE).');
  }
  process.exit(0);
}

console.error('forge lint reported errors or warnings.');
process.exit(res.status || 1);
