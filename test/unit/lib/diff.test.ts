import { describe, expect, it } from 'vitest';
import { classifyDroppedPath, parseUnifiedDiff, reduceDiff } from '../../../src/lib/diff';

const SAMPLE_DIFF = [
  'diff --git a/package-lock.json b/package-lock.json',
  'index 111..222 100644',
  '--- a/package-lock.json',
  '+++ b/package-lock.json',
  '@@ -1,2 +1,2 @@',
  '-"version": "1.0.0"',
  '+"version": "1.0.1"',
  'diff --git a/dist/bundle.min.js b/dist/bundle.min.js',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/dist/bundle.min.js',
  '@@ -0,0 +1,1 @@',
  '+console.log("built");',
  'diff --git a/assets/logo.png b/assets/logo.png',
  'Binary files /dev/null and b/assets/logo.png differ',
  'diff --git a/services/billing/client.ts b/services/billing/client.ts',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/services/billing/client.ts',
  '@@ -0,0 +1,3 @@',
  '+export async function chargeLedger() {',
  '+  return fetch("http://ledger.internal/charge");',
  '+}',
].join('\n');

describe('diff parser & reducer', () => {
  it('classifies lockfiles, generated bundles, and binaries', () => {
    expect(classifyDroppedPath('package-lock.json')).toBe('lockfile');
    expect(classifyDroppedPath('apps/web/pnpm-lock.yaml')).toBe('lockfile');
    expect(classifyDroppedPath('dist/main.js')).toBe('generated');
    expect(classifyDroppedPath('public/app.min.css')).toBe('generated');
    expect(classifyDroppedPath('logo.png')).toBe('binary');
    expect(classifyDroppedPath('readme.bin', 'GIT binary patch')).toBe('binary');
    expect(classifyDroppedPath('services/billing/client.ts')).toBeUndefined();
  });

  it('parses file statuses cleanly and drops noise files in reduceDiff', () => {
    const parsed = parseUnifiedDiff(SAMPLE_DIFF);
    expect(parsed).toHaveLength(4);
    expect(parsed[3]).toMatchObject({ path: 'services/billing/client.ts', status: 'added', lineCount: 4 });

    const reduced = reduceDiff(SAMPLE_DIFF);
    expect(reduced.keptFiles).toEqual(['services/billing/client.ts']);
    expect(reduced.droppedFiles).toEqual([
      { path: 'package-lock.json', reason: 'lockfile' },
      { path: 'dist/bundle.min.js', reason: 'generated' },
      { path: 'assets/logo.png', reason: 'binary' },
    ]);
    expect(reduced.text).toContain('### File: services/billing/client.ts (added)');
    expect(reduced.text).toContain('Omitted files (3): package-lock.json [lockfile]');
    expect(reduced.truncated).toBe(false);
  });

  it('caps files and hunk lines and flags truncated', () => {
    const twoFiles = [
      'diff --git a/src/a.ts b/src/a.ts',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1 +1,25 @@',
      ...Array.from({ length: 25 }, (_, i) => `+line ${i}`),
      'diff --git a/src/b.ts b/src/b.ts',
      '--- a/src/b.ts',
      '+++ b/src/b.ts',
      '@@ -1 +1 @@',
      '+export const b = 2;',
    ].join('\n');

    const reduced = reduceDiff(twoFiles, { maxFiles: 1, maxLines: 20 });
    expect(reduced.truncated).toBe(true);
    expect(reduced.keptFiles).toEqual(['src/a.ts']);
    expect(reduced.droppedFiles).toEqual([{ path: 'src/b.ts', reason: 'truncated' }]);
    expect(reduced.text).toContain('... [diff hunk truncated]');
  });

  it('parses file paths with spaces and prevents one giant file from starving later files', () => {
    const giantAndSmall = [
      'diff --git a/src/my folder/giant file.ts b/src/my folder/giant file.ts',
      '--- a/src/my folder/giant file.ts',
      '+++ b/src/my folder/giant file.ts',
      '@@ -1 +1,40 @@',
      ...Array.from({ length: 40 }, (_, i) => `+giant line ${i}`),
      'diff --git a/src/billing client.ts b/src/billing client.ts',
      '--- a/src/billing client.ts',
      '+++ b/src/billing client.ts',
      '@@ -1 +1,2 @@',
      '+export const callLedger = () => fetch("http://ledger");',
    ].join('\n');

    const parsed = parseUnifiedDiff(giantAndSmall);
    expect(parsed.map((p) => p.path)).toEqual(['src/my folder/giant file.ts', 'src/billing client.ts']);

    const reduced = reduceDiff(giantAndSmall, { maxLines: 30, maxLinesPerFile: 10 });
    expect(reduced.keptFiles).toEqual(['src/my folder/giant file.ts', 'src/billing client.ts']);
    expect(reduced.text).toContain('callLedger');
    expect(reduced.truncated).toBe(true);
  });
});
