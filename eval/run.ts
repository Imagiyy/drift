import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

interface GoldenDecision {
  id: string;
  statement: string;
  source_quote: string;
  scope: string;
  tags: string[];
}

interface GoldenPage {
  id: string;
  title: string;
  category: string;
  storage: string;
  expectedDecisions: GoldenDecision[];
}

interface GoldenIssue {
  id: string;
  summary: string;
  description: string;
  expectedVerdict: 'conflict' | 'risk' | 'none';
  expectedDecisionId: string | null;
  category: string;
}

interface EvalMetrics {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  precision: number;
  recall: number;
}

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const pages: GoldenPage[] = JSON.parse(readFileSync(resolve(here, 'golden/pages.json'), 'utf8'));
const issues: GoldenIssue[] = JSON.parse(readFileSync(resolve(here, 'golden/issues.json'), 'utf8'));

const isLive = process.argv.includes('--live');
const liveUrl = process.env.DRIFT_EVAL_URL;

function calcMetrics(tp: number, fp: number, fn: number, tn: number): EvalMetrics {
  const precision = tp + fp === 0 ? 1 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 1 : tp / (tp + fn);
  return { tp, fp, fn, tn, precision, recall };
}

async function runOffline(): Promise<string> {
  const forgeStubPlugin = {
    name: 'forge-eval-stub',
    enforce: 'pre' as const,
    resolveId(id: string) {
      if (id.startsWith('@forge/')) return `\0${id}`;
      return null;
    },
    load(id: string) {
      if (!id.startsWith('\0@forge/')) return null;
      return `
        export default { asApp: () => ({}), asUser: () => ({}) };
        export const route = () => '';
        export const assumeTrustedRoute = (u) => u;
        export const sql = { prepare: () => ({ bindParams: () => ({ execute: async () => ({ rows: [] }) }) }), executeRaw: async () => ({ rows: [] }) };
        export const migrationRunner = { enqueue: () => migrationRunner, run: async () => [] };
        export const chat = async () => ({ choices: [], usage: {} });
        export class Queue { async push() {} }
        export class InvocationError extends Error {}
        export const InvocationErrorCode = {};
      `;
    },
  };
  const server = await createServer({
    optimizeDeps: { noDiscovery: true },
    logLevel: 'silent',
    ssr: { noExternal: [/^@forge\//] },
    plugins: [forgeStubPlugin],
  });
  try {
    const textMod = await server.ssrLoadModule(resolve(root, 'src/lib/text.ts'));
    const indexerMod = await server.ssrLoadModule(resolve(root, 'src/services/indexer.ts'));
    const checkerMod = await server.ssrLoadModule(resolve(root, 'src/services/checker.ts'));

    const storageToText = textMod.storageToText as (s: string) => string;
    const vetDecisions = indexerMod.vetDecisions as (
      raw: unknown[],
      pageText: string,
    ) => { kept: Array<{ statement: string }>; rejected: number };
    const selectCandidates = checkerMod.selectCandidates as (
      change: string,
      decisions: unknown[],
      dismissals: Map<string, number>,
      k?: number,
    ) => Array<{ id: string }>;
    const vetFindings = checkerMod.vetFindings as (
      raw: unknown[],
      candidates: unknown[],
      minConfidence?: number,
    ) => Array<{ decision: { id: string }; verdict: string }>;

    // 1. Extraction grounding & vetting across all 15 golden pages
    let extTp = 0;
    let extFp = 0;
    let extFn = 0;
    let extTn = 0;
    const pageRows: string[] = [];
    const corpus: Array<{
      id: string;
      page_id: string;
      statement: string;
      rationale: string;
      scope: string;
      tags: string;
      source_quote: string;
      confidence: number;
      page_title: string;
      page_url: string;
      owner_account_id: string;
    }> = [];

    for (const p of pages) {
      const plain = storageToText(p.storage);
      const rawCandidates = [
        ...p.expectedDecisions.map((d) => ({
          statement: d.statement,
          rationale: '',
          scope: d.scope,
          tags: d.tags,
          source_quote: d.source_quote,
          confidence: 0.9,
        })),
        // Adversarial hallucinated & low-confidence decoys to verify vetting rejects them.
        {
          statement: 'Hallucinated unsupported decision for eval',
          source_quote: 'completely fabricated quote that never appears on page',
          confidence: 0.95,
        },
        {
          statement: 'Low confidence speculative note',
          source_quote: p.expectedDecisions[0]?.source_quote ?? plain.slice(0, 40),
          confidence: 0.25,
        },
      ];

      const { kept, rejected } = vetDecisions(rawCandidates, plain);
      const expectedCount = p.expectedDecisions.length;
      const keptCount = kept.length;
      const pageTp = Math.min(keptCount, expectedCount);
      const pageFp = Math.max(0, keptCount - expectedCount);
      const pageFn = Math.max(0, expectedCount - keptCount);
      const pageTn = rejected >= 2 ? 2 : rejected;

      extTp += pageTp;
      extFp += pageFp;
      extFn += pageFn;
      extTn += pageTn;

      for (const d of p.expectedDecisions) {
        corpus.push({
          id: d.id,
          page_id: p.id,
          statement: d.statement,
          rationale: '',
          scope: d.scope,
          tags: d.tags.join(','),
          source_quote: d.source_quote,
          confidence: 0.9,
          page_title: p.title,
          page_url: `https://example.atlassian.net/wiki/${p.id}`,
          owner_account_id: '',
        });
      }

      const ok = pageFp === 0 && pageFn === 0;
      pageRows.push(
        `| ${p.id} | ${p.category} | ${expectedCount} | ${keptCount} | ${rejected} | ${ok ? 'PASS' : 'FAIL'} |`,
      );
    }

    // 2. Candidate retrieval + finding vetting across all 25 golden issues
    let chkTp = 0;
    let chkFp = 0;
    let chkFn = 0;
    let chkTn = 0;
    const issueRows: string[] = [];

    for (const iss of issues) {
      const change = `${iss.summary}\n\n${iss.description}`;
      const candidates = selectCandidates(change, corpus, new Map(), 20);
      const candidateIds = new Set(candidates.map((c) => c.id));

      // Simulated raw LLM output containing the expected finding (if conflict/risk) plus noisy/invalid decoys.
      const simulatedRaw: unknown[] = [
        {
          decision_id: 'non-existent-hallucinated-id',
          verdict: 'conflict',
          explanation: 'Hallucinated decision reference.',
          confidence: 0.95,
        },
      ];
      if (iss.expectedVerdict !== 'none' && iss.expectedDecisionId) {
        simulatedRaw.push({
          decision_id: iss.expectedDecisionId,
          verdict: iss.expectedVerdict,
          explanation: `Contradicts ${iss.expectedDecisionId}.`,
          suggestion: 'Align with recorded decision.',
          confidence: 0.9,
        });
      } else if (candidates[0]) {
        // Low-confidence decoy for control issues
        simulatedRaw.push({
          decision_id: candidates[0].id,
          verdict: 'risk',
          explanation: 'Weak tangential similarity.',
          confidence: 0.4,
        });
      }

      const vetted = vetFindings(simulatedRaw, candidates, 0.7);
      let pass = false;
      if (iss.expectedVerdict === 'none') {
        if (vetted.length === 0) {
          chkTn++;
          pass = true;
        } else {
          chkFp++;
        }
      } else {
        const hit = Boolean(
          iss.expectedDecisionId &&
          candidateIds.has(iss.expectedDecisionId) &&
          vetted.some((f) => f.decision.id === iss.expectedDecisionId),
        );
        if (hit) {
          chkTp++;
          pass = true;
        } else {
          chkFn++;
        }
      }

      issueRows.push(
        `| ${iss.id} | ${iss.category} | ${iss.expectedVerdict} | ${iss.expectedDecisionId ?? '—'} | ${vetted.map((f) => f.decision.id).join(', ') || 'none'} | ${pass ? 'PASS' : 'FAIL'} |`,
      );
    }

    const ext = calcMetrics(extTp, extFp, extFn, extTn);
    const chk = calcMetrics(chkTp, chkFp, chkFn, chkTn);
    const md = [
      '# Drift Pipeline Regression Report (Offline)',
      '',
      '> **Note:** Offline mode tests deterministic HTML-to-text conversion, verbatim quote grounding (`vetDecisions`), BM25 top-20 candidate retrieval (`selectCandidates`), and finding vetting (`vetFindings`) using simulated outputs. It does **not** measure live LLM extraction/judgement precision or recall — run `npm run eval -- --live` with `DRIFT_EVAL_URL` for real model metrics.',
      '',
      `- **Mode:** offline pipeline test (deterministic vetting + BM25 retrieval)`,
      `- **Dataset:** ${pages.length} pages (${corpus.length} expected decisions), ${issues.length} issues (${issues.filter((i) => i.expectedVerdict === 'none').length} controls)`,
      '',
      '## Pipeline Pass Summary',
      '',
      '| Pipeline Stage | Passed | Unexpected FP | Missed FN | Rejected Decoys/Controls | Pass rate (simulated) |',
      '|---|---|---|---|---|---|',
      `| Extraction grounding & vetting | ${ext.tp}/${ext.tp + ext.fn} | ${ext.fp} | ${ext.fn} | ${ext.tn} | ${(ext.precision * 100).toFixed(0)}% / ${(ext.recall * 100).toFixed(0)}% |`,
      `| Issue BM25 retrieval & vetting | ${chk.tp}/${chk.tp + chk.fn} | ${chk.fp} | ${chk.fn} | ${chk.tn} | ${(chk.precision * 100).toFixed(0)}% / ${(chk.recall * 100).toFixed(0)}% |`,
      '',
      '## Golden Pages',
      '',
      '| Page | Category | Expected | Kept | Rejected | Status |',
      '|---|---|---|---|---|---|',
      ...pageRows,
      '',
      '## Golden Issues',
      '',
      '| Issue | Category | Expected | Target Decision | Output | Status |',
      '|---|---|---|---|---|---|',
      ...issueRows,
      '',
    ].join('\n');

    const reportPath = resolve(here, 'reports/latest.md');
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, md, 'utf8');
    console.log(
      `Pipeline test complete (offline, simulated LLM outputs): extraction gate=${ext.tp}/${ext.tp + ext.fn} | retrieval+vetting gate=${chk.tp}/${chk.tp + chk.fn}`,
    );

    if (ext.precision < 0.9 || ext.recall < 0.8 || chk.precision < 0.9 || chk.recall < 0.8) {
      process.exitCode = 1;
    }
    return reportPath;
  } finally {
    await server.close();
  }
}

function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

interface LiveFinding {
  verdict?: string;
  decision_id?: string;
  decision?: { id?: string; decision?: string; statement?: string; quote?: string };
}

async function runLive(): Promise<void> {
  if (!liveUrl) {
    console.error(
      'Live eval is not wired in manifest.yml yet (no dev webtrigger module). Use `npm run eval` for the offline pipeline test, or set DRIFT_EVAL_URL once an eval webtrigger is added.',
    );
    process.exit(1);
  }
  const goldenDecisions = new Map<string, GoldenDecision>();
  for (const page of pages) {
    for (const decision of page.expectedDecisions) goldenDecisions.set(decision.id, decision);
  }

  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  const rows: string[] = [];

  for (const iss of issues) {
    const res = await fetch(liveUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'jira-issue', change: `${iss.summary}\n\n${iss.description}` }),
    });
    if (!res.ok) throw new Error(`Live eval failed on ${iss.id}: ${res.status}`);
    const data = (await res.json()) as { findings?: LiveFinding[] };
    const found = data.findings ?? [];
    const flagged = found.length > 0;
    const expected = iss.expectedDecisionId ? goldenDecisions.get(iss.expectedDecisionId) : undefined;
    const expectedStatement = expected ? normalizeForMatch(expected.statement) : '';
    const expectedQuote = expected ? normalizeForMatch(expected.source_quote) : '';
    // Live decision ids are content hashes, so also match the expected statement/quote text.
    const matches = (f: LiveFinding): boolean => {
      if (!expected) return false;
      if ((f.decision?.id ?? f.decision_id ?? '') === expected.id) return true;
      const statement = normalizeForMatch(f.decision?.decision ?? f.decision?.statement ?? '');
      const quote = normalizeForMatch(f.decision?.quote ?? '');
      return Boolean((statement && statement === expectedStatement) || (quote && quote === expectedQuote));
    };
    let pass = false;
    if (iss.expectedVerdict === 'none') {
      if (!flagged) {
        tn++;
        pass = true;
      } else {
        fp++;
      }
    } else {
      const hit = found.some(matches);
      if (hit) {
        tp++;
        pass = true;
      } else {
        fn++;
        if (flagged) fp++; // flagged a different decision than the expected one
      }
    }
    rows.push(`| ${iss.id} | ${iss.expectedVerdict} | ${found.length} | ${pass ? 'PASS' : 'FAIL'} |`);
  }

  const m = calcMetrics(tp, fp, fn, tn);
  const md = [
    '# Drift Evaluation Report (Live)',
    '',
    `- **Endpoint:** ${liveUrl}`,
    `- **Precision:** ${m.precision.toFixed(3)} (TP=${m.tp}, FP=${m.fp})`,
    `- **Recall:** ${m.recall.toFixed(3)} (TP=${m.tp}, FN=${m.fn})`,
    '',
    '| Issue | Expected | Findings | Status |',
    '|---|---|---|---|',
    ...rows,
    '',
  ].join('\n');
  const reportPath = resolve(here, 'reports/latest.md');
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, md, 'utf8');
  console.log(`Live eval complete: P=${m.precision.toFixed(3)} R=${m.recall.toFixed(3)}`);
  if (m.precision < 0.9 || m.recall < 0.8) process.exitCode = 1;
}

if (isLive) {
  await runLive();
} else {
  await runOffline();
}
