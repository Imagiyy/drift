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

const text = (t: string, marks?: object[]) => ({ type: 'text', text: t || ' ', ...(marks ? { marks } : {}) });
const strong = (t: string) => text(t, [{ type: 'strong' }]);
const link = (t: string, href: string) =>
  /^https?:\/\//i.test(href) ? text(t, [{ type: 'link', attrs: { href } }]) : text(t);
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
      para(text(`"${f.sourceQuote}" — `, [{ type: 'em' }]), link(f.pageTitle, f.pageUrl)),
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

export interface BriefCommentInput {
  issueKey: string;
  summary: string;
  conflicts: Array<{ verdict: 'conflict' | 'risk'; statement: string; explanation: string }>;
  decisions: Array<{
    statement: string;
    relevance: string;
    pageTitle: string;
    pageUrl: string;
    ownerName?: string;
    ownerAccountId?: string;
  }>;
  openQuestions: string[];
  recommendedActions: string[];
}

export function buildContextBriefComment(brief: BriefCommentInput): object {
  const content: object[] = [
    {
      type: 'panel',
      attrs: { panelType: brief.conflicts.some((c) => c.verdict === 'conflict') ? 'warning' : 'info' },
      content: [para(strong(`Drift Context Brief for ${brief.issueKey}`)), para(text(brief.summary))],
    },
  ];

  if (brief.conflicts.length > 0) {
    content.push(para(strong('Potential Conflicts & Risks')));
    content.push({
      type: 'bulletList',
      content: brief.conflicts.map((c) => ({
        type: 'listItem',
        content: [
          para(strong(c.verdict === 'conflict' ? '⛔ Conflict: ' : '⚠️ Risk: '), text(c.statement)),
          para(text(c.explanation)),
        ],
      })),
    });
  }

  if (brief.decisions.length > 0) {
    content.push(para(strong('Relevant Documented Decisions')));
    content.push({
      type: 'bulletList',
      content: brief.decisions.map((d) => ({
        type: 'listItem',
        content: [
          para(
            text(`${d.statement} (`),
            link(d.pageTitle, d.pageUrl),
            text(d.ownerName ? `, owner: ${d.ownerName})` : d.ownerAccountId ? `, owner: ${d.ownerAccountId})` : ')'),
          ),
          para(text(d.relevance)),
        ],
      })),
    });
  }

  if (brief.openQuestions.length > 0) {
    content.push(para(strong('Open Questions')));
    content.push({
      type: 'bulletList',
      content: brief.openQuestions.map((q) => ({ type: 'listItem', content: [para(text(q))] })),
    });
  }

  if (brief.recommendedActions.length > 0) {
    content.push(para(strong('Recommended Next Steps')));
    content.push({
      type: 'bulletList',
      content: brief.recommendedActions.map((a) => ({ type: 'listItem', content: [para(text(a))] })),
    });
  }

  return { type: 'doc', version: 1, content };
}

export interface DoneConflictItem {
  decisionStatement: string;
  pageTitle: string;
  pageUrl: string;
  findingId: string;
}

export function buildDoneConflictPromptComment(issueKey: string, conflicts: DoneConflictItem[]): object {
  return {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'panel',
        attrs: { panelType: 'warning' },
        content: [
          para(
            strong(
              `${issueKey} moved to Done with ${conflicts.length} open decision conflict${conflicts.length > 1 ? 's' : ''}.`,
            ),
          ),
          para(
            text(
              'If this work intentionally changed the team convention, please update the linked Confluence decision page so Drift stays accurate (or resolve the finding in the Drift panel).',
            ),
          ),
        ],
      },
      {
        type: 'bulletList',
        content: conflicts.map((c) => ({
          type: 'listItem',
          content: [
            para(text(c.decisionStatement), text(' — '), link(c.pageTitle, c.pageUrl)),
            para(text(`Finding ${c.findingId}`, [{ type: 'code' }])),
          ],
        })),
      },
    ],
  };
}

export function buildStaleDecisionTaskAdf(input: {
  decisionStatement: string;
  sourceQuote: string;
  staleReason: string;
  pageTitle: string;
  pageUrl: string;
  triggerRef: string;
  triggerUrl?: string;
}): object {
  const triggerNodes = input.triggerUrl ? [link(input.triggerRef, input.triggerUrl)] : [text(input.triggerRef)];

  return {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'panel',
        attrs: { panelType: 'warning' },
        content: [para(strong('Possibly stale decision detected by Drift')), para(text(input.staleReason))],
      },
      para(strong('Decision: '), text(input.decisionStatement)),
      ...(input.sourceQuote ? [{ type: 'blockquote', content: [para(text(input.sourceQuote))] }] : []),
      para(strong('Source Confluence page: '), link(input.pageTitle, input.pageUrl)),
      para(strong('Triggered by shipped work: '), ...triggerNodes),
      para(
        text(
          'Please review and update the Confluence decision page if this convention intentionally changed. Re-indexing the updated page clears the possibly stale flag automatically.',
        ),
      ),
    ],
  };
}
