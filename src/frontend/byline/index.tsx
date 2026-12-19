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
import React, { useEffect, useRef, useState } from 'react';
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
  const [actionError, setActionError] = useState<string | undefined>(undefined);
  const pollTimers = useRef<Array<ReturnType<typeof setTimeout>>>([]);

  useEffect(() => {
    return () => {
      for (const timer of pollTimers.current) clearTimeout(timer);
      pollTimers.current = [];
    };
  }, []);

  if (!context || !pageId) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="small" />
        <Text>Loading Drift decisions...</Text>
      </Inline>
    );
  }

  const handleReindex = async (clearStale = false) => {
    setQueueing(true);
    setNotice(undefined);
    setActionError(undefined);
    for (const timer of pollTimers.current) clearTimeout(timer);
    pollTimers.current = [];
    try {
      await invoke('reindexPage', { pageId, clearStale });
      setNotice('Re-index queued. Refreshing automatically in a few seconds...');
      pollTimers.current = [
        setTimeout(() => void reload(), 4000),
        setTimeout(() => {
          void reload().finally(() => setNotice(undefined));
        }, 10000),
      ];
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e));
    } finally {
      setQueueing(false);
    }
  };

  const decisions = data?.decisions ?? [];
  const staleCount = decisions.filter((d) => d.status === 'possibly_stale').length;
  const visibleError = actionError ?? error;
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
          <Button
            appearance="subtle"
            isDisabled={loading}
            onClick={() => {
              setNotice(undefined);
              void reload();
            }}
          >
            Refresh
          </Button>
          <Button appearance="primary" isDisabled={queueing} onClick={() => void handleReindex(staleCount > 0)}>
            {queueing ? 'Queueing...' : staleCount > 0 ? 'Mark reviewed & re-index' : 'Re-index page'}
          </Button>
        </Inline>
      </Inline>

      {ownerSummary ? <Text>{ownerSummary}</Text> : null}

      {staleCount > 0 ? (
        <SectionMessage appearance="warning">
          <Text>
            {`${staleCount} decision${staleCount === 1 ? ' is' : 's are'} flagged as possibly stale because shipped work diverged. Update the page text or click Mark reviewed & re-index to clear the warning.`}
          </Text>
        </SectionMessage>
      ) : null}

      {notice ? (
        <SectionMessage appearance="information">
          <Text>{notice}</Text>
        </SectionMessage>
      ) : null}

      {visibleError ? (
        <SectionMessage appearance="error">
          <Text>{visibleError}</Text>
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
