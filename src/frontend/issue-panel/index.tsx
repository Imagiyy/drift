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
import type { PanelFindingView } from '../../handlers/resolvers/issuePanel';
import { FindingCard } from '../shared/components/FindingCard';
import { useResolver } from '../shared/hooks/useResolver';

interface ListResponse {
  issueKey: string;
  findings: PanelFindingView[];
  lastCheck?: {
    consideredCount: number;
    totalDecisions: number;
  };
}

function IssuePanelApp() {
  const context = useProductContext();
  const issueKey = (context?.extension as { issue?: { key?: string } } | undefined)?.issue?.key;
  const { data, loading, error, reload } = useResolver<ListResponse>('listFindings', { issueKey }, Boolean(issueKey));
  const [busyId, setBusyId] = useState<string | undefined>(undefined);
  const [rechecking, setRechecking] = useState(false);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [actionError, setActionError] = useState<string | undefined>(undefined);
  const pollTimers = useRef<Array<ReturnType<typeof setTimeout>>>([]);

  useEffect(() => {
    return () => {
      for (const timer of pollTimers.current) clearTimeout(timer);
      pollTimers.current = [];
    };
  }, []);

  if (!context || !issueKey) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="small" />
        <Text>Loading Drift findings...</Text>
      </Inline>
    );
  }

  const handleAction = async (findingId: string, status: 'dismissed' | 'resolved') => {
    setBusyId(findingId);
    setNotice(undefined);
    setActionError(undefined);
    try {
      await invoke('setFindingStatus', { issueKey, findingId, status });
      await reload();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(undefined);
    }
  };

  const handleRecheck = async () => {
    setRechecking(true);
    setNotice(undefined);
    setActionError(undefined);
    for (const timer of pollTimers.current) clearTimeout(timer);
    pollTimers.current = [];
    try {
      await invoke('recheck', { issueKey });
      setNotice('Re-check queued. Refreshing automatically in a few seconds...');
      pollTimers.current = [
        setTimeout(() => void reload(), 4000),
        setTimeout(() => {
          void reload().finally(() => setNotice(undefined));
        }, 10000),
      ];
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e));
    } finally {
      setRechecking(false);
    }
  };

  const findings = data?.findings ?? [];
  const openCount = findings.filter((f) => f.status === 'open').length;
  const visibleError = actionError ?? error;
  const lastCheck = data?.lastCheck;
  const partialCoverage =
    lastCheck && lastCheck.totalDecisions > 0 && lastCheck.consideredCount < lastCheck.totalDecisions;

  return (
    <Stack space="space.150">
      <Inline spread="space-between" alignBlock="center">
        <Text>{openCount > 0 ? `${openCount} open finding${openCount > 1 ? 's' : ''}` : 'No open findings'}</Text>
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
          <Button appearance="primary" isDisabled={rechecking} onClick={() => void handleRecheck()}>
            {rechecking ? 'Queueing...' : 'Re-check now'}
          </Button>
        </Inline>
      </Inline>

      {partialCoverage ? (
        <SectionMessage appearance="information">
          <Text>
            {lastCheck.consideredCount === 0
              ? `Keyword ranking matched 0 of ${lastCheck.totalDecisions} active decisions on this ticket; synonym-only rules may not be checked.`
              : `Last check evaluated top ${lastCheck.consideredCount} keyword-matched decisions of ${lastCheck.totalDecisions} active rules.`}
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

      {!loading && findings.length === 0 ? (
        <EmptyState
          header="No decision conflicts found"
          description="Drift has not flagged any contradictions against your team's Confluence decisions on this issue."
        />
      ) : null}

      {findings.map((finding) => (
        <FindingCard
          key={finding.id}
          finding={finding}
          busy={busyId === finding.id}
          onAction={(id, status) => void handleAction(id, status)}
        />
      ))}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <IssuePanelApp />
  </React.StrictMode>,
);
