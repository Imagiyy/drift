#!/usr/bin/env node
/**
 * Release helper: validates typecheck/lint/tests/format and bumps package.json version.
 *
 *   node scripts/release.mjs [patch|minor|major|x.y.z] [--dry-run]
 */
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const bump = args.find((a) => !a.startsWith('--')) ?? 'patch';

function nextSemver(current, spec) {
  if (/^\d+\.\d+\.\d+$/.test(spec)) return spec;
  const parts = current.split('.').map((n) => Number(n));
  if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n))) {
    throw new Error(`Invalid current version: ${current}`);
  }
  const [maj, min, pat] = parts;
  if (spec === 'major') return `${maj + 1}.0.0`;
  if (spec === 'minor') return `${maj}.${min + 1}.0`;
  if (spec === 'patch') return `${maj}.${min}.${pat + 1}`;
  throw new Error(`Unsupported version spec "${spec}". Use patch | minor | major | x.y.z.`);
}

const pkgPath = join(process.cwd(), 'package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
const targetVersion = nextSemver(pkg.version, bump);

console.log(`Drift release check: ${pkg.version} -> ${targetVersion}${dryRun ? ' (dry-run)' : ''}`);
execSync('npm run check && npm run format:check', { stdio: 'inherit' });

if (!dryRun) {
  pkg.version = targetVersion;
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
  console.log(`Updated package.json to ${targetVersion}.`);
}

console.log('\nNext release steps:');
console.log(`  1. Move [Unreleased] notes to [${targetVersion}] in CHANGELOG.md`);
console.log(`  2. git add package.json CHANGELOG.md && git commit -m "Release v${targetVersion}"`);
console.log(`  3. git tag v${targetVersion} && git push origin main --tags`);
console.log('  4. forge deploy -e production --approve MAJOR_VERSION_RULE');
