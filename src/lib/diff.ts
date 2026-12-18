import { CONFIG } from '../config';
import type { PullRequestDiffFile, ReducedDiff } from '../types/change';

const LOCKFILE_BASENAMES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'bun.lock',
  'gemfile.lock',
  'cargo.lock',
  'poetry.lock',
  'pipfile.lock',
  'composer.lock',
  'podfile.lock',
  'go.sum',
  'shrinkwrap.yaml',
]);

const GENERATED_PATTERNS = [
  /(^|\/)(dist|build|out|coverage|\.next|\.nuxt|\.svelte-kit)\//i,
  /\.min\.(js|css)$/i,
  /\.map$/i,
  /\.generated\.[a-z0-9]+$/i,
  /\.pb\.go$/i,
  /\.g\.dart$/i,
];

const BINARY_EXT_PATTERN = /\.(png|jpe?g|gif|webp|ico|pdf|zip|tar|gz|woff2?|ttf|eot|exe|dll|so|dylib)$/i;

export function classifyDroppedPath(path: string, blockText = ''): 'lockfile' | 'generated' | 'binary' | undefined {
  const clean = path.trim();
  const base = (clean.split('/').pop() ?? clean).toLowerCase();
  if (LOCKFILE_BASENAMES.has(base) || base.endsWith('.lock')) return 'lockfile';
  if (GENERATED_PATTERNS.some((re) => re.test(clean))) return 'generated';
  if (BINARY_EXT_PATTERN.test(clean) || /^(Binary files .* differ|GIT binary patch)$/m.test(blockText)) {
    return 'binary';
  }
  return undefined;
}

function unquoteGitPath(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.replace(/^["']|["']$/g, '').replace(/^[ab]\//, '');
}

/**
 * Parse a unified `git diff` into per-file blocks. Handles created, deleted,
 * renamed, and binary entries without failing on malformed headers.
 */
export function parseUnifiedDiff(rawDiff: string): PullRequestDiffFile[] {
  if (!rawDiff.trim()) return [];
  const blocks = rawDiff.split(/(?=^diff --git )/m).filter((b) => b.trim().length > 0);
  const files: PullRequestDiffFile[] = [];

  for (const block of blocks) {
    const lines = block.split('\n');
    const header = lines[0] ?? '';
    const gitMatch = /^diff --git a\/(.+?) b\/(.+)$/.exec(header) ?? /^diff --git (.+?) (.+)$/.exec(header);
    let path = gitMatch?.[2] ? unquoteGitPath(gitMatch[2]) : '';
    let oldPath = gitMatch?.[1] ? unquoteGitPath(gitMatch[1]) : undefined;

    for (const line of lines.slice(1, 8)) {
      if (line.startsWith('+++ ') && line !== '+++ /dev/null') {
        path = unquoteGitPath(line.slice(4));
      } else if (line.startsWith('--- ') && line !== '--- /dev/null') {
        oldPath = unquoteGitPath(line.slice(4));
      }
    }
    if (!path && oldPath) path = oldPath;
    if (!path) continue;

    let status: PullRequestDiffFile['status'] = 'modified';
    if (block.includes('\nnew file mode ') || block.includes('\n--- /dev/null')) status = 'added';
    else if (block.includes('\ndeleted file mode ') || block.includes('\n+++ /dev/null')) status = 'deleted';
    else if (block.includes('\nrename from ')) status = 'renamed';

    const droppedReason = classifyDroppedPath(path, block);
    const hunkStart = lines.findIndex((l) => l.startsWith('@@'));
    const hunks = hunkStart >= 0 ? lines.slice(hunkStart) : [];
    files.push({
      path,
      oldPath: oldPath !== path ? oldPath : undefined,
      status,
      hunks,
      lineCount: hunks.length,
      droppedReason,
    });
  }

  return files;
}

export interface ReduceDiffOptions {
  maxFiles?: number;
  maxLines?: number;
  maxLinesPerFile?: number;
}

const DEFAULT_MAX_LINES_PER_FILE = 250;

/**
 * Reduce a raw unified PR diff before sending it to the LLM: drop lockfiles,
 * generated artifacts and binary diffs, then cap file count, per-file hunks, and total line count.
 */
export function reduceDiff(rawDiff: string, opts: ReduceDiffOptions = {}): ReducedDiff {
  const maxFiles = Math.max(1, opts.maxFiles ?? CONFIG.maxPrDiffFiles);
  const maxLines = Math.max(20, opts.maxLines ?? CONFIG.maxPrDiffLines);
  const maxLinesPerFile = Math.max(10, opts.maxLinesPerFile ?? DEFAULT_MAX_LINES_PER_FILE);
  const parsed = parseUnifiedDiff(rawDiff);

  const keptFiles: string[] = [];
  const droppedFiles: Array<{ path: string; reason: string }> = [];
  const chunks: string[] = [];
  let usedLines = 0;
  let truncated = false;

  for (const file of parsed) {
    if (file.droppedReason) {
      droppedFiles.push({ path: file.path, reason: file.droppedReason });
      continue;
    }
    if (keptFiles.length >= maxFiles || usedLines >= maxLines) {
      file.droppedReason = 'truncated';
      droppedFiles.push({ path: file.path, reason: 'truncated' });
      truncated = true;
      continue;
    }

    const header = `### File: ${file.path} (${file.status})`;
    const remaining = maxLines - usedLines - 1;
    const perFileLimit = Math.min(remaining, maxLinesPerFile);
    let bodyLines = file.hunks;
    if (bodyLines.length > perFileLimit) {
      bodyLines = [...bodyLines.slice(0, Math.max(1, perFileLimit)), '... [diff hunk truncated]'];
      truncated = true;
    }
    usedLines += 1 + bodyLines.length;
    keptFiles.push(file.path);
    chunks.push([header, ...bodyLines].join('\n'));
  }

  const summary =
    droppedFiles.length > 0
      ? `\n\n---\nOmitted files (${droppedFiles.length}): ${droppedFiles
          .map((d) => `${d.path} [${d.reason}]`)
          .join(', ')}`
      : '';

  return {
    text: chunks.join('\n\n') + summary,
    files: parsed,
    keptFiles,
    droppedFiles,
    truncated,
  };
}
