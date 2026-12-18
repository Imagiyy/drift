import type { Verdict } from '../types/finding';

export const PR_COMMENT_MARKER = '<!-- drift:findings -->';

export interface PrFindingCommentItem {
  verdict: Verdict;
  decisionStatement: string;
  explanation: string;
  suggestion: string;
  confidence: number;
  pageTitle: string;
  pageUrl: string;
  sourceQuote: string;
  findingId: string;
}

export function sanitizeMarkdownText(text: string): string {
  return text.replaceAll('<!--', '&lt;!--');
}

function escapeBlockquote(text: string): string {
  return sanitizeMarkdownText(text)
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');
}

function formatSourceLink(title: string, url: string): string {
  const safeTitle = sanitizeMarkdownText(title).replace(/[[\]]/g, '\\$&');
  return /^https?:\/\//i.test(url) ? `[${safeTitle}](${url})` : safeTitle;
}

export function buildPrFindingsMarkdown(findings: PrFindingCommentItem[], referencedJiraKeys: string[] = []): string {
  const conflicts = findings.filter((f) => f.verdict === 'conflict').length;
  const risks = findings.length - conflicts;
  const parts: string[] = [];
  if (conflicts) parts.push(`${conflicts} decision conflict${conflicts === 1 ? '' : 's'}`);
  if (risks) parts.push(`${risks} risk${risks === 1 ? '' : 's'}`);

  const lines: string[] = [PR_COMMENT_MARKER, `### Drift — ${parts.join(', ') || 'decision review'}`, ''];
  if (referencedJiraKeys.length > 0) {
    lines.push(`Referenced Jira issues: ${referencedJiraKeys.join(', ')}`);
    lines.push('');
  }

  for (const f of findings) {
    const label = f.verdict === 'conflict' ? '**CONFLICT**' : '**RISK**';
    const pct = Math.round(f.confidence * 100);
    const source = formatSourceLink(f.pageTitle, f.pageUrl);
    lines.push(`${label} (${pct}% confidence) — ${sanitizeMarkdownText(f.decisionStatement)}`);
    lines.push('');
    lines.push(sanitizeMarkdownText(f.explanation));
    if (f.suggestion) {
      lines.push('');
      lines.push(`*Suggestion:* ${sanitizeMarkdownText(f.suggestion)}`);
    }
    if (f.sourceQuote) {
      lines.push('');
      lines.push(escapeBlockquote(f.sourceQuote));
    }
    lines.push('');
    lines.push(`Source: ${source} · Finding ID: \`${f.findingId}\``);
    lines.push('');
    lines.push('---');
    lines.push('');
  }

  return lines.join('\n').trim();
}
