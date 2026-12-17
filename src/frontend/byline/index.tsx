import { invoke } from '@forge/bridge';
import ForgeReconciler, {
  Button,
  EmptyState,
  Inline,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  useProductContext,
} from '@forge/react';
import React, { useState } from 'react';
import type { BylineResponse } from '../../handlers/resolvers/byline';
import { DecisionCard } from '../shared/components/DecisionCard';
import { useResolver } from '../shared/hooks/useResolver';

function BylinePopupApp() {
  const context = useProductContext();
  const ext = context?.extension as { content?: { id?: string }; contentId?: string } | undefined;
  const pageId = ext?.content?.id ?? ext?.contentId;
  const { data, loading, error, reload } = useResolver<BylineResponse>(
    'listPageDecisions',
    { pageId },
    Boolean(pageId),
  );
  const [queueing, setQueueing] = useState(false);
  const [notice, setNotice] = useState<string | undefined>(undefined);

  if (!context || !pageId) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="small" />
        <Text>Loading Drift decisions...</Text>
      </Inline>
    );
  }

  const handleReindex = async () => {
    setQueueing(true);
    setNotice(undefined);
    try {
      await invoke('reindexPage', { pageId });
      setNotice('Re-index queued. Updates appear automatically once processed.');
    } finally {
      setQueueing(false);
    }
  };

  const decisions = data?.decisions ?? [];
  const staleCount = decisions.filter((d) => d.status === 'possibly_stale').length;
  const ownerSummary = [
    data?.ownerName ? `Owner: ${data.ownerName}` : data?.ownerAccountId ? `Owner: ${data.ownerAccountId}` : undefined,
    data?.teamName ? `Team: ${data.teamName}` : undefined,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Stack space="space.150">
      <Inline spread="space-between" alignBlock="center">
        <Text>
          {`${decisions.length} decision${decisions.length === 1 ? '' : 's'}`}
          {staleCount > 0 ? ` · ${staleCount} possibly stale` : ''}
        </Text>
        <Inline space="space.100">
          <Button appearance="subtle" isDisabled={loading} onClick={() => void reload()}>
            Refresh
          </Button>
          <Button appearance="primary" isDisabled={queueing} onClick={() => void handleReindex()}>
            {queueing ? 'Queueing...' : 'Re-index page'}
          </Button>
        </Inline>
      </Inline>

      {ownerSummary ? <Text>{ownerSummary}</Text> : null}

      {staleCount > 0 ? (
        <SectionMessage appearance="warning">
          <Text>
            {`${staleCount} decision${staleCount === 1 ? ' is' : 's are'} flagged as possibly stale because shipped work diverged. Update the page text and click Re-index page to clear the warning.`}
          </Text>
        </SectionMessage>
      ) : null}

      {notice ? (
        <SectionMessage appearance="information">
          <Text>{notice}</Text>
        </SectionMessage>
      ) : null}

      {error ? (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}

      {loading && !data ? <Spinner size="medium" /> : null}

      {!loading && decisions.length === 0 ? (
        <EmptyState
          header="No decisions indexed on this page"
          description="Click Re-index page if you added architectural decisions to this Confluence page."
        />
      ) : null}

      {decisions.map((decision) => (
        <DecisionCard key={decision.id} decision={decision} />
      ))}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <BylinePopupApp />
  </React.StrictMode>,
);
