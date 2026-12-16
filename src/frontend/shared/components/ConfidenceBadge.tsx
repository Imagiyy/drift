import { Inline, Lozenge } from '@forge/react';

export interface ConfidenceBadgeProps {
  verdict: 'conflict' | 'risk';
  confidence: number;
  status?: 'open' | 'dismissed' | 'resolved';
}

export function ConfidenceBadge({ verdict, confidence, status }: ConfidenceBadgeProps) {
  const pct = Math.round(confidence * 100);
  return (
    <Inline space="space.100" alignBlock="center">
      <Lozenge appearance={verdict === 'conflict' ? 'removed' : 'moved'} isBold>
        {verdict === 'conflict' ? 'Conflict' : 'Risk'}
      </Lozenge>
      <Lozenge appearance="default">{`${pct}% confidence`}</Lozenge>
      {status && status !== 'open' ? (
        <Lozenge appearance={status === 'resolved' ? 'success' : 'inprogress'}>{status}</Lozenge>
      ) : null}
    </Inline>
  );
}
