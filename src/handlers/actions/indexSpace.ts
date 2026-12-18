import { listSpacePageIds } from '../../atlassian/confluence';
import { getSettings } from '../../services/settings';
import type { ActionPayload } from '../../types/events';
import { enqueuePages } from '../triggers/confluence';
import { safely, str } from './shared';

const MAX_SPACE_INDEX_PAGES = 1000;

export const indexSpace = (payload: ActionPayload) =>
  safely('indexSpace', async () => {
    const spaceKey = str(payload.spaceKey, 255);
    if (!spaceKey) return { error: 'Provide a Confluence space key.' };

    const settings = await getSettings();
    if (settings.watchedSpaces.length > 0 && !settings.watchedSpaces.includes(spaceKey)) {
      return {
        spaceKey,
        queuedPages: 0,
        skipped: true,
        note: `Space "${spaceKey}" is not in the configured watched spaces list. Ask an admin to add it in Drift Settings.`,
      };
    }

    // Enforce user permissions via asUser() so Rovo callers cannot trigger indexing on restricted spaces.
    const ids = await listSpacePageIds(spaceKey, MAX_SPACE_INDEX_PAGES, true);
    await enqueuePages(ids);
    const truncated = ids.length >= MAX_SPACE_INDEX_PAGES;
    return {
      spaceKey,
      queuedPages: ids.length,
      ...(truncated ? { truncated: true } : {}),
      note: truncated
        ? `Queued the first ${MAX_SPACE_INDEX_PAGES} pages (space may contain more). Indexing runs in the background; unchanged pages are skipped.`
        : 'Indexing runs in the background; unchanged pages are skipped. Ask for status in a minute or two.',
    };
  });
