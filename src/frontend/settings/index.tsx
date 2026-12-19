import ForgeReconciler, {
  Button,
  Checkbox,
  Heading,
  Inline,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  Textfield,
} from '@forge/react';
import React, { useEffect, useState } from 'react';
import type { AdminSettingsResponse } from '../../handlers/resolvers/settings';
import type { CommentMode } from '../../types/settings';
import { callResolver } from '../shared/hooks/useResolver';

const COMMENT_MODE_OPTIONS = [
  { label: 'Post Jira/PR comments + issue panel (default)', value: 'comment' },
  { label: 'Panel only (quiet mode — record findings without posting comments)', value: 'panel-only' },
];

function SettingsApp() {
  const [data, setData] = useState<AdminSettingsResponse | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [indexing, setIndexing] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState<string | undefined>(undefined);

  const [watchedSpaces, setWatchedSpaces] = useState<string[]>([]);
  const [extraSpaces, setExtraSpaces] = useState('');
  const [commentMode, setCommentMode] = useState<CommentMode>('comment');
  const [minFindingConfidence, setMinFindingConfidence] = useState('0.7');
  const [minDecisionConfidence, setMinDecisionConfidence] = useState('0.5');
  const [extractModel, setExtractModel] = useState('claude-haiku-5-5');
  const [checkModel, setCheckModel] = useState('claude-sonnet-5-5');
  const [staleTaskProjectKey, setStaleTaskProjectKey] = useState('');
  const [spaceToIndex, setSpaceToIndex] = useState('');

  const load = async () => {
    setLoading(true);
    setError(undefined);
    try {
      const res = await callResolver<AdminSettingsResponse>('getAdminSettings', {});
      setData(res);
      setWatchedSpaces(res.settings.watchedSpaces);
      setCommentMode(res.settings.commentMode);
      setMinFindingConfidence(String(res.settings.minFindingConfidence));
      setMinDecisionConfidence(String(res.settings.minDecisionConfidence));
      setExtractModel(res.settings.extractModel);
      setCheckModel(res.settings.checkModel);
      setStaleTaskProjectKey(res.settings.staleTaskProjectKey ?? '');
      setSpaceToIndex((prev) => prev || (res.settings.watchedSpaces[0] ?? ''));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const toggleWatched = (key: string) => {
    setWatchedSpaces((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const handleSave = async () => {
    setSaving(true);
    setNotice(undefined);
    setError(undefined);
    try {
      const manual = extraSpaces
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const combinedSpaces = Array.from(new Set([...watchedSpaces, ...manual]));
      const saved = await callResolver<AdminSettingsResponse['settings']>('saveAdminSettings', {
        watchedSpaces: combinedSpaces,
        commentMode,
        minFindingConfidence: Number(minFindingConfidence),
        minDecisionConfidence: Number(minDecisionConfidence),
        extractModel,
        checkModel,
        staleTaskProjectKey,
      });
      setWatchedSpaces(saved.watchedSpaces);
      setExtraSpaces('');
      setNotice('Drift settings saved and applied.');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleIndexSpace = async () => {
    setIndexing(true);
    setNotice(undefined);
    setError(undefined);
    try {
      const res = await callResolver<{ queuedPages: number; spaceKey: string }>('indexSpace', {
        spaceKey: spaceToIndex,
      });
      setNotice(`Queued ${res.queuedPages} page(s) in space ${res.spaceKey} for indexing.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setIndexing(false);
    }
  };

  if (loading) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="medium" />
        <Text>Loading Drift admin settings...</Text>
      </Inline>
    );
  }

  const modelOptions = (data?.allowedModels ?? ['claude-haiku-5-5', 'claude-sonnet-5-5']).map((m) => ({
    label: m,
    value: m,
  }));
  const projectOptions = [
    { label: 'Auto-detect from related Jira issue or first project', value: '' },
    ...(data?.projects ?? []).map((p) => ({ label: `${p.name} (${p.key})`, value: p.key })),
  ];
  const knownSpaceKeys = new Set((data?.spaces ?? []).map((s) => s.key));
  const customWatched = watchedSpaces.filter((k) => !knownSpaceKeys.has(k));

  return (
    <Stack space="space.250">
      <Stack space="space.050">
        <Text>Configure watched Confluence spaces, noise thresholds, comment behavior, and Forge LLM models.</Text>
        {data?.stats ? (
          <Text>{`Current index: ${data.stats.pages} pages · ${data.stats.decisions} decisions · ${data.stats.openFindings} open findings`}</Text>
        ) : null}
      </Stack>

      {notice ? (
        <SectionMessage appearance="success">
          <Text>{notice}</Text>
        </SectionMessage>
      ) : null}

      {error ? (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}

      {data ? (
        <Stack space="space.200">
          <Stack space="space.100">
            <Heading as="h3" size="small">
              Watched Confluence spaces
            </Heading>
            <Text>Leave all unchecked to index pages across every Confluence space Drift can access.</Text>
            {(data.spaces ?? []).map((s) => (
              <Checkbox
                key={s.id}
                label={`${s.name} (${s.key})`}
                isChecked={watchedSpaces.includes(s.key)}
                onChange={() => toggleWatched(s.key)}
              />
            ))}
            {customWatched.length > 0 ? <Text>{`Additional watched keys: ${customWatched.join(', ')}`}</Text> : null}
            <Textfield
              name="extra-watched-spaces"
              placeholder="Add space keys (comma-separated, e.g. ENG, ARCH)"
              value={extraSpaces}
              onChange={(e) => setExtraSpaces(typeof e.target.value === 'string' ? e.target.value : '')}
            />
          </Stack>

          <Stack space="space.100">
            <Heading as="h3" size="small">
              Noise & comment mode
            </Heading>
            <Select
              options={COMMENT_MODE_OPTIONS}
              value={COMMENT_MODE_OPTIONS.find((o) => o.value === commentMode)}
              onChange={(opt) => {
                const v = (opt as { value?: string } | null)?.value;
                if (v === 'panel-only' || v === 'comment') setCommentMode(v);
              }}
            />
            <Inline space="space.200" shouldWrap>
              <Stack space="space.050">
                <Text>Minimum decision confidence (0.10 – 0.99)</Text>
                <Textfield
                  name="min-decision-confidence"
                  value={minDecisionConfidence}
                  onChange={(e) =>
                    setMinDecisionConfidence(typeof e.target.value === 'string' ? e.target.value : '0.5')
                  }
                />
              </Stack>
              <Stack space="space.050">
                <Text>Minimum finding confidence (0.10 – 0.99)</Text>
                <Textfield
                  name="min-finding-confidence"
                  value={minFindingConfidence}
                  onChange={(e) => setMinFindingConfidence(typeof e.target.value === 'string' ? e.target.value : '0.7')}
                />
              </Stack>
            </Inline>
          </Stack>

          <Stack space="space.100">
            <Heading as="h3" size="small">
              Atlassian-hosted LLM models
            </Heading>
            <Inline space="space.200" shouldWrap>
              <Stack space="space.050">
                <Text>Extraction & summary model</Text>
                <Select
                  options={modelOptions}
                  value={modelOptions.find((o) => o.value === extractModel)}
                  onChange={(opt) => {
                    const v = (opt as { value?: string } | null)?.value;
                    if (v) setExtractModel(v);
                  }}
                />
              </Stack>
              <Stack space="space.050">
                <Text>Contradiction check model</Text>
                <Select
                  options={modelOptions}
                  value={modelOptions.find((o) => o.value === checkModel)}
                  onChange={(opt) => {
                    const v = (opt as { value?: string } | null)?.value;
                    if (v) setCheckModel(v);
                  }}
                />
              </Stack>
            </Inline>
          </Stack>

          <Stack space="space.100">
            <Heading as="h3" size="small">
              Default Jira project for stale-decision tasks
            </Heading>
            <Select
              options={projectOptions}
              value={projectOptions.find((o) => o.value === staleTaskProjectKey) ?? projectOptions[0]}
              onChange={(opt) => {
                const v = (opt as { value?: string } | null)?.value;
                setStaleTaskProjectKey(v ?? '');
              }}
            />
          </Stack>

          <Inline space="space.100">
            <Button appearance="primary" isDisabled={saving} onClick={() => void handleSave()}>
              {saving ? 'Saving...' : 'Save settings'}
            </Button>
          </Inline>

          <Stack space="space.100">
            <Heading as="h3" size="small">
              Index a Confluence space
            </Heading>
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Textfield
                name="index-space-key"
                placeholder="Confluence space key (e.g. ENG)"
                value={spaceToIndex}
                onChange={(e) => setSpaceToIndex(typeof e.target.value === 'string' ? e.target.value : '')}
              />
              <Button appearance="default" isDisabled={indexing} onClick={() => void handleIndexSpace()}>
                {indexing ? 'Queueing...' : 'Index space'}
              </Button>
            </Inline>
          </Stack>
        </Stack>
      ) : null}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <SettingsApp />
  </React.StrictMode>,
);
