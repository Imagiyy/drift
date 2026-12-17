import { Box, Inline, SectionMessage, Stack, Text, xcss } from '@forge/react';
import type { BylineDecisionView } from '../../../handlers/resolvers/byline';
import { StatusLozenge } from './StatusLozenge';

const cardStyle = xcss({
  padding: 'space.150',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius',
});

export function DecisionCard({ decision }: { decision: BylineDecisionView }) {
  return (
    <Box xcss={cardStyle}>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center">
          <StatusLozenge status={decision.status} />
          {decision.scope ? <Text>{`Scope: ${decision.scope}`}</Text> : null}
        </Inline>
        <Text>{decision.statement}</Text>
        {decision.rationale ? <Text>{`Why: ${decision.rationale}`}</Text> : null}
        {decision.quote ? <Text>{`"${decision.quote}"`}</Text> : null}
        {decision.status === 'possibly_stale' && decision.staleReason ? (
          <SectionMessage appearance="warning">
            <Text>{decision.staleReason}</Text>
          </SectionMessage>
        ) : null}
      </Stack>
    </Box>
  );
}
