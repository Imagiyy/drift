import { Box, Button, ButtonGroup, Link, Stack, Text, xcss } from '@forge/react';
import type { PanelFindingView } from '../../../handlers/resolvers/issuePanel';
import { ConfidenceBadge } from './ConfidenceBadge';

const cardStyle = xcss({
  padding: 'space.150',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius',
});

export interface FindingCardProps {
  finding: PanelFindingView;
  busy?: boolean;
  onAction: (findingId: string, status: 'dismissed' | 'resolved') => void;
}

export function FindingCard({ finding, busy = false, onAction }: FindingCardProps) {
  return (
    <Box xcss={cardStyle}>
      <Stack space="space.100">
        <ConfidenceBadge verdict={finding.verdict} confidence={finding.confidence} status={finding.status} />
        <Text>{finding.decisionStatement}</Text>
        <Text>{finding.explanation}</Text>
        {finding.suggestion ? <Text>{`Suggestion: ${finding.suggestion}`}</Text> : null}
        {finding.sourceQuote ? <Text>{`"${finding.sourceQuote}"`}</Text> : null}
        {finding.pageUrl ? (
          <Link href={finding.pageUrl} openNewTab>
            {finding.pageTitle}
          </Link>
        ) : (
          <Text>{finding.pageTitle}</Text>
        )}
        {finding.status === 'open' ? (
          <ButtonGroup>
            <Button appearance="subtle" isDisabled={busy} onClick={() => onAction(finding.id, 'dismissed')}>
              Dismiss
            </Button>
            <Button appearance="default" isDisabled={busy} onClick={() => onAction(finding.id, 'resolved')}>
              Resolve
            </Button>
          </ButtonGroup>
        ) : null}
      </Stack>
    </Box>
  );
}
