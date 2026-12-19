import ForgeReconciler, {
  Button,
  Checkbox,
  Heading,
  Inline,
  ProgressBar,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  Textfield,
} from '@forge/react';
import React, { useEffect, useRef, useState } from 'react';
import type { DashboardData } from '../../handlers/resolvers/dashboard';
import { DriftEmptyState } from '../shared/components/EmptyState';
import { callResolver, useResolver } from '../shared/hooks/useResolver';
import { DecisionTable } from './DecisionTable';
import { KpiTiles } from './KpiTiles';

function DashboardApp() {
  const { data, loading, error, reload } = useResolver<DashboardData>('getDashboardData', {});
  const [selectedSpaces, setSelectedSpaces] = useState<string[]>([]);
  const [manualSpace, setManualSpace] = useState('');
  const [manualKey, setManualKey] = useState(0);
  const [indexing, setIndexing] = useState(false);
  const [showIndexer, setShowIndexer] = useState(false);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [actionError, setActionError] = useState<string | undefined>(undefined);
  const pollTimers = useRef<Array<ReturnType<typeof setTimeout>>>([]);

  useEffect(() => {
    return () => {
      for (const t of pollTimers.current) clearTimeout(t);
      pollTimers.current = [];
    };
  }, []);

  const toggleSpace = (key: string) => {
    setSelectedSpaces((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const handleIndexSelected = async () => {
    const manual = manualSpace
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const spaceKeys = Array.from(new Set([...selectedSpaces, ...manual]));
    if (spaceKeys.length === 0) {
      setActionError('Pick at least one Confluence space or enter a space key (e.g. ENG).');
      return;
    }

    setIndexing(true);
    setNotice(undefined);
    setActionError(undefined);
    for (const t of pollTimers.current) clearTimeout(t);
    pollTimers.current = [];

    try {
      const res = await callResolver<{ queuedPages: number; spaces: string[] }>('indexSpaces', { spaceKeys });
      setNotice(
        `Queued ${res.queuedPages} page${res.queuedPages === 1 ? '' : 's'} from ${res.spaces.join(', ')}. Extracting decisions in the background...`,
      );
      setShowIndexer(false);
      setManualSpace('');
      setManualKey((k) => k + 1);
      for (const timer of pollTimers.current) clearTimeout(timer);
      pollTimers.current = [
        setTimeout(() => void reload(), 5000),
        setTimeout(() => {
          void reload().finally(() => setNotice(undefined));
        }, 12000),
      ];
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e));
    } finally {
      setIndexing(false);
    }
  };

  if (loading && !data) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="medium" />
        <Text>Loading Drift decision registry...</Text>
      </Inline>
    );
  }

  const metrics = data?.metrics;
  const decisions = data?.decisions ?? [];
  const spaces = data?.spaces ?? [];
  const isEmptyFirstRun = Boolean(metrics && metrics.pages === 0 && decisions.length === 0);
  const visibleError = actionError ?? error;

  const onboardingPicker = (
    <Stack space="space.150">
      <Heading as="h3" size="small">
        Pick Confluence spaces to index
      </Heading>
      {spaces.length > 0 ? (
        <Stack space="space.050">
          {spaces.map((s) => (
            <Checkbox
              key={s.id}
              label={`${s.name} (${s.key})`}
              isChecked={selectedSpaces.includes(s.key)}
              onChange={() => toggleSpace(s.key)}
            />
          ))}
        </Stack>
      ) : (
        <Text>Enter Confluence space keys below (e.g. ENG):</Text>
      )}
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Textfield
          key={manualKey}
          name="manual-spaces"
          placeholder="Additional space keys (e.g. ENG, ARCH)"
          defaultValue=""
          onChange={(e) => setManualSpace(typeof e.target.value === 'string' ? e.target.value : '')}
        />
        <Button appearance="primary" isDisabled={indexing} onClick={() => void handleIndexSelected()}>
          {indexing ? 'Queueing pages...' : 'Index selected spaces'}
        </Button>
      </Inline>
    </Stack>
  );

  return (
    <Stack space="space.250">
      <Inline spread="space-between" alignBlock="center" shouldWrap>
        <Stack space="space.050">
          <Heading as="h1" size="large">
            Drift Decisions
          </Heading>
          <Text>Verified architectural and team decisions indexed from Confluence and synced repositories.</Text>
        </Stack>
        <Inline space="space.100">
          <Button appearance="subtle" isDisabled={loading} onClick={() => void reload()}>
            Refresh
          </Button>
          {!isEmptyFirstRun ? (
            <Button appearance="default" onClick={() => setShowIndexer((v) => !v)}>
              {showIndexer ? 'Hide space indexer' : 'Index spaces'}
            </Button>
          ) : null}
        </Inline>
      </Inline>

      {notice ? (
        <SectionMessage appearance="information">
          <Stack space="space.100">
            <Text>{notice}</Text>
            <ProgressBar isIndeterminate ariaLabel="Indexing Confluence pages" />
          </Stack>
        </SectionMessage>
      ) : null}

      {visibleError ? (
        <SectionMessage appearance="error">
          <Text>{visibleError}</Text>
        </SectionMessage>
      ) : null}

      {isEmptyFirstRun ? (
        <DriftEmptyState
          header="Welcome to Drift"
          description="Index a Confluence space containing ADRs, standards, or runbooks so Drift can verify Jira issues, Bitbucket PRs, and coding-agent diffs."
        >
          {onboardingPicker}
        </DriftEmptyState>
      ) : (
        <Stack space="space.250">
          {showIndexer ? onboardingPicker : null}
          {metrics ? <KpiTiles metrics={metrics} /> : null}
          {decisions.length > 20 ? (
            <SectionMessage appearance="information">
              <Text>
                Contradiction checks pre-filter larger registries (above 20 decisions) via BM25 keyword ranking before
                invoking Sonnet, so unrelated-wording synonym conflicts may not be evaluated unless searched explicitly.
              </Text>
            </SectionMessage>
          ) : null}
          <DecisionTable decisions={decisions} />
        </Stack>
      )}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <DashboardApp />
  </React.StrictMode>,
);
