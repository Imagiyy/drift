import { z } from 'zod';

const confidence = z.coerce.number().min(0).max(1);

export const ExtractedDecision = z.object({
  statement: z.string().min(5).max(500),
  rationale: z.string().max(1000).optional().default(''),
  scope: z.string().max(200).optional().default(''),
  tags: z.array(z.string().max(40)).max(10).optional().default([]),
  source_quote: z.string().min(5).max(1000),
  confidence,
});
export type ExtractedDecision = z.infer<typeof ExtractedDecision>;

export const ExtractionResult = z.object({
  decisions: z.array(z.unknown()).max(40),
});

export const CheckFinding = z.object({
  decision_id: z.string(),
  verdict: z.enum(['conflict', 'risk']),
  explanation: z.string().min(5).max(1200),
  suggestion: z.string().max(800).optional().default(''),
  confidence,
});
export type CheckFinding = z.infer<typeof CheckFinding>;

export const CheckResult = z.object({
  findings: z.array(z.unknown()).max(40),
});

export const SupersessionMatch = z.object({
  old_decision_id: z.string(),
  new_decision_index: z.coerce.number().int().min(0),
  reason: z.string().max(500).optional().default(''),
});
export type SupersessionMatch = z.infer<typeof SupersessionMatch>;

export const SupersessionResult = z.object({
  superseded: z.array(z.unknown()).max(40),
});

export const BriefDecisionRef = z.object({
  decision_id: z.string(),
  relevance: z.string().min(5).max(600),
});
export type BriefDecisionRef = z.infer<typeof BriefDecisionRef>;

export const BriefResult = z.object({
  summary: z.string().min(10).max(1500),
  relevant_decisions: z.array(BriefDecisionRef).max(10).optional().default([]),
  open_questions: z.array(z.string().max(400)).max(8).optional().default([]),
  recommended_actions: z.array(z.string().max(400)).max(8).optional().default([]),
});
export type BriefResult = z.infer<typeof BriefResult>;

export const StaleDecisionMatch = z.object({
  decision_id: z.string(),
  stale: z.boolean(),
  reason: z.string().min(5).max(800),
  confidence,
});
export type StaleDecisionMatch = z.infer<typeof StaleDecisionMatch>;

export const StaleCheckResult = z.object({
  results: z.array(z.unknown()).max(20),
});

/**
 * Parse an array item-by-item so one malformed entry doesn't throw away
 * every valid one. Invalid items are counted for observability.
 */
export function parseEach<T>(items: unknown[], schema: z.ZodType<T>): { ok: T[]; rejected: number } {
  const ok: T[] = [];
  let rejected = 0;
  for (const item of items) {
    const r = schema.safeParse(item);
    if (r.success) ok.push(r.data);
    else rejected++;
  }
  return { ok, rejected };
}
