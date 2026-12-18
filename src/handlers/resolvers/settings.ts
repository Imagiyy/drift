import Resolver from '@forge/resolver';
import { type ConfluenceSpaceSummary, listSpacePageIds, listSpaces } from '../../atlassian/confluence';
import { isJiraAdminAsUser, type JiraProjectSummary, listJiraProjects } from '../../atlassian/jira';
import * as repo from '../../db/repo';
import { errMessage, log } from '../../lib/log';
import { getSettings, updateSettings } from '../../services/settings';
import type { Settings } from '../../types/settings';
import { enqueuePages } from '../triggers/confluence';

export const ALLOWED_MODELS = [
  'claude-haiku-5-5',
  'claude-haiku-4-5-20251001',
  'claude-sonnet-5-5',
  'claude-sonnet-5',
  'claude-sonnet-4-6',
  'claude-opus-5-5',
  'claude-opus-5',
  'claude-opus-4-8',
  'claude-opus-4-7',
  'claude-opus-4-6',
] as const;

export interface AdminSettingsResponse {
  settings: Settings;
  spaces: ConfluenceSpaceSummary[];
  projects: JiraProjectSummary[];
  stats: { pages: number; decisions: number; openFindings: number };
  allowedModels: readonly string[];
}

interface AdminResolverContext {
  accountId?: string;
  principal?: { accountId?: string };
}

async function assertJiraAdmin(): Promise<void> {
  const admin = await isJiraAdminAsUser();
  if (!admin) {
    throw new Error('Only Jira administrators can view or modify Drift settings.');
  }
}

export async function getAdminSettingsForUser(): Promise<AdminSettingsResponse> {
  await assertJiraAdmin();
  const [settings, spaces, projects, stats] = await Promise.all([
    getSettings(true),
    listSpaces(true, 100),
    listJiraProjects(true, 50),
    repo.stats(),
  ]);
  return { settings, spaces, projects, stats, allowedModels: ALLOWED_MODELS };
}

export async function saveAdminSettingsForUser(
  payload: Record<string, unknown> | undefined,
  context: AdminResolverContext | undefined,
): Promise<Settings> {
  await assertJiraAdmin();
  const actor = context?.accountId ?? context?.principal?.accountId ?? 'unknown';
  const patch: Partial<Settings> = {};

  if (Array.isArray(payload?.watchedSpaces)) {
    patch.watchedSpaces = payload.watchedSpaces
      .filter((s): s is string => typeof s === 'string')
      .map((s) => s.trim())
      .filter((s) => /^[a-zA-Z0-9_-]{1,255}$/.test(s))
      .slice(0, 50);
  } else if (typeof payload?.watchedSpacesText === 'string') {
    patch.watchedSpaces = payload.watchedSpacesText
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^[a-zA-Z0-9_-]{1,255}$/.test(s))
      .slice(0, 50);
  }

  if (payload?.minFindingConfidence !== undefined) {
    const val = Number(payload.minFindingConfidence);
    if (!Number.isFinite(val) || val < 0.1 || val > 0.99) {
      throw new Error('Minimum finding confidence must be between 0.10 and 0.99.');
    }
    patch.minFindingConfidence = val;
  }

  if (payload?.minDecisionConfidence !== undefined) {
    const val = Number(payload.minDecisionConfidence);
    if (!Number.isFinite(val) || val < 0.1 || val > 0.99) {
      throw new Error('Minimum decision confidence must be between 0.10 and 0.99.');
    }
    patch.minDecisionConfidence = val;
  }

  if (payload?.commentMode === 'comment' || payload?.commentMode === 'panel-only') {
    patch.commentMode = payload.commentMode;
  }

  if (typeof payload?.extractModel === 'string' && payload.extractModel.trim()) {
    const m = payload.extractModel.trim();
    if (!(ALLOWED_MODELS as readonly string[]).includes(m)) {
      throw new Error(`Unsupported extract model "${m}".`);
    }
    patch.extractModel = m;
  }

  if (typeof payload?.checkModel === 'string' && payload.checkModel.trim()) {
    const m = payload.checkModel.trim();
    if (!(ALLOWED_MODELS as readonly string[]).includes(m)) {
      throw new Error(`Unsupported check model "${m}".`);
    }
    patch.checkModel = m;
  }

  if (typeof payload?.staleTaskProjectKey === 'string') {
    const k = payload.staleTaskProjectKey.trim().toUpperCase();
    if (k && !/^[A-Z][A-Z0-9_]{0,15}$/.test(k)) {
      throw new Error(`Invalid Jira project key "${k}".`);
    }
    patch.staleTaskProjectKey = k;
  }

  const saved = await updateSettings(patch, actor);
  log.info('settings.saved', { actor, commentMode: saved.commentMode, watchedCount: saved.watchedSpaces.length });
  return saved;
}

export async function indexSpaceFromAdmin(
  payload: Record<string, unknown> | undefined,
): Promise<{ queuedPages: number; spaceKey: string }> {
  await assertJiraAdmin();
  const spaceKey = typeof payload?.spaceKey === 'string' ? payload.spaceKey.trim() : '';
  if (!/^[a-zA-Z0-9_-]{1,255}$/.test(spaceKey)) {
    throw new Error('Provide a valid Confluence space key.');
  }
  const ids = await listSpacePageIds(spaceKey, 500, true);
  const queuedPages = ids.length > 0 ? await enqueuePages(ids) : 0;
  log.info('settings.index_space.queued', { spaceKey, queuedPages });
  return { queuedPages, spaceKey };
}

const resolver = new Resolver();

resolver.define('getAdminSettings', async () => {
  try {
    return await getAdminSettingsForUser();
  } catch (e) {
    log.error('resolver.settings.get.failed', { error: errMessage(e) });
    throw e;
  }
});

resolver.define('saveAdminSettings', async ({ payload, context }) => {
  try {
    return await saveAdminSettingsForUser(payload as Record<string, unknown>, context as AdminResolverContext);
  } catch (e) {
    log.error('resolver.settings.save.failed', { error: errMessage(e) });
    throw e;
  }
});

resolver.define('indexSpace', async ({ payload }) => {
  try {
    return await indexSpaceFromAdmin(payload as Record<string, unknown>);
  } catch (e) {
    log.error('resolver.settings.index.failed', { error: errMessage(e) });
    throw e;
  }
});

export const settingsResolver = resolver.getDefinitions();
