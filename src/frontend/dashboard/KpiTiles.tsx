import { Box, Heading, Inline, Lozenge, Stack, Text, xcss } from '@forge/react';
import type { DashboardMetrics } from '../../db/repo';

const tileStyle = xcss({
  padding: 'space.200',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius',
});

export function KpiTiles({ metrics }: { metrics: DashboardMetrics }) {
  const dismissalPct = `${Math.round(metrics.dismissalRate * 100)}%`;

  return (
    <Inline space="space.200" shouldWrap>
      <Box xcss={tileStyle}>
        <Stack space="space.050">
          <Text>Active decisions</Text>
          <Heading as="h2" size="large">
            {String(metrics.activeDecisions)}
          </Heading>
          <Lozenge appearance="default">{`${metrics.pages} page${metrics.pages === 1 ? '' : 's'} indexed`}</Lozenge>
        </Stack>
      </Box>

      <Box xcss={tileStyle}>
        <Stack space="space.050">
          <Text>Open conflicts</Text>
          <Heading as="h2" size="large">
            {String(metrics.openConflicts)}
          </Heading>
          <Lozenge appearance={metrics.openConflicts > 0 ? 'removed' : 'success'}>
            {`${metrics.openFindings} total open finding${metrics.openFindings === 1 ? '' : 's'}`}
          </Lozenge>
        </Stack>
      </Box>

      <Box xcss={tileStyle}>
        <Stack space="space.050">
          <Text>Possibly stale</Text>
          <Heading as="h2" size="large">
            {String(metrics.staleDecisions)}
          </Heading>
          <Lozenge appearance={metrics.staleDecisions > 0 ? 'moved' : 'success'}>
            {`${metrics.supersededDecisions} superseded`}
          </Lozenge>
        </Stack>
      </Box>

      <Box xcss={tileStyle}>
        <Stack space="space.050">
          <Text>Dismissal rate</Text>
          <Heading as="h2" size="large">
            {dismissalPct}
          </Heading>
          <Lozenge appearance="inprogress">
            {`${metrics.dismissedFindings} dismissed / ${metrics.totalFindings} total`}
          </Lozenge>
        </Stack>
      </Box>
    </Inline>
  );
}
