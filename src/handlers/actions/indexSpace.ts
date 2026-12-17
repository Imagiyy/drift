import { listSpacePageIds } from '../../atlassian/confluence';
import type { ActionPayload } from '../../types/events';
import { enqueuePages } from '../triggers/confluence';
import { safely, str } from './shared';

export const indexSpace = (payload: ActionPayload) =>
  safely('indexSpace', async () => {
    const spaceKey = str(payload.spaceKey, 255);
    if (!spaceKey) return { error: 'Provide a Confluence space key.' };
    // Enforce user permissions via asUser() so Rovo callers cannot trigger indexing on restricted spaces.
    const ids = await listSpacePageIds(spaceKey, 1000, true);
    await enqueuePages(ids);
    return {
      spaceKey,
      queuedPages: ids.length,
      note: 'Indexing runs in the background; unchanged pages are skipped. Ask for status in a minute or two.',
    };
  });
