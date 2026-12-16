/** Builders for the Jira comment Drift posts. Pure functions, unit-tested. */

export interface CommentFinding {
  verdict: 'conflict' | 'risk';
  decisionStatement: string;
  explanation: string;
  suggestion: string;
  confidence: number;
  pageTitle: string;
  pageUrl: string;
  sourceQuote: string;
  findingId: string;
}

const text = (t: string, marks?: object[]) => ({ type: 'text', text: t, ...(marks ? { marks } : {}) });
const strong = (t: string) => text(t, [{ type: 'strong' }]);
const link = (t: string, href: string) => (href ? text(t, [{ type: 'link', attrs: { href } }]) : text(t));
const para = (...content: object[]) => ({ type: 'paragraph', content });

export function buildFindingsComment(findings: CommentFinding[]): object {
  const conflicts = findings.filter((f) => f.verdict === 'conflict').length;
  const risks = findings.length - conflicts;
  const headline = [
    conflicts ? `${conflicts} conflict${conflicts > 1 ? 's' : ''}` : '',
    risks ? `${risks} risk${risks > 1 ? 's' : ''}` : '',
  ]
    .filter(Boolean)
    .join(' and ');

  const items = findings.map((f) => ({
    type: 'listItem',
    content: [
      para(
        strong(f.verdict === 'conflict' ? '⛔ Conflict: ' : '⚠️ Risk: '),
        text(f.decisionStatement),
        text(` (${Math.round(f.confidence * 100)}% confidence)`, [{ type: 'em' }]),
      ),
      para(text(f.explanation)),
      ...(f.suggestion ? [para(strong('Suggestion: '), text(f.suggestion))] : []),
      {
        type: 'blockquote',
        content: [para(text(`"${f.sourceQuote}"  — `), link(f.pageTitle, f.pageUrl))],
      },
      para(text(`Finding ${f.findingId}`, [{ type: 'code' }])),
    ],
  }));

  return {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'panel',
        attrs: { panelType: conflicts ? 'error' : 'warning' },
        content: [
          para(strong(`Drift found ${headline} with documented team decisions.`)),
          para(
            text(
              'Each item cites the decision record it came from. If the change is intentional, update the source page so the decision stays true. ' +
                'To dismiss a false alarm, ask the Drift agent in Rovo: "dismiss finding <id>".',
            ),
          ),
        ],
      },
      { type: 'bulletList', content: items },
    ],
  };
}
