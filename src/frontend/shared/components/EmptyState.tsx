import { Box, EmptyState, Stack, xcss } from '@forge/react';
import type { ReactNode } from 'react';

const containerStyle = xcss({
  padding: 'space.250',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius',
});

export interface DriftEmptyStateProps {
  header: string;
  description: string;
  children?: ReactNode;
}

export function DriftEmptyState({ header, description, children }: DriftEmptyStateProps) {
  return (
    <Box xcss={containerStyle}>
      <Stack space="space.200">
        <EmptyState header={header} description={description} />
        {children}
      </Stack>
    </Box>
  );
}

