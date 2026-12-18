import { createHash } from 'node:crypto';

/** Text utilities: turning Confluence storage format and Jira ADF into plain text. */

const ENTITIES: Record<string, string> = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&rsquo;': "'",
  '&lsquo;': "'",
  '&rdquo;': '"',
  '&ldquo;': '"',
  '&ndash;': '-',
  '&mdash;': '-',
};

const BLOCK_TAGS =
  /<\/?(p|div|h[1-6]|li|ul|ol|tr|table|blockquote|pre|br|hr|ac:task|ac:layout-section|ac:layout-cell)[^>]*>/gi;

/** Convert Confluence storage-format XHTML to readable plain text. */
export function storageToText(storage: string): string {
  return collapse(
    storage
      // Drop macro parameters (noise like colour names, ids) but keep macro bodies.
      .replace(/<ac:parameter[^>]*>[\s\S]*?<\/ac:parameter>/gi, ' ')
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/<(td|th)[^>]*>/gi, ' | ')
      .replace(BLOCK_TAGS, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&[a-z#0-9]+;/gi, (e) => ENTITIES[e.toLowerCase()] ?? decodeNumeric(e)),
  );
}

function decodeNumeric(entity: string): string {
  const m = /^&#(x?)([0-9a-f]+);$/i.exec(entity);
  if (!m) return ' ';
  const code = parseInt(m[2]!, m[1] ? 16 : 10);
  // Untrusted page HTML can contain out-of-range numeric entities; never let them throw.
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return ' ';
  return String.fromCodePoint(code);
}

interface AdfNode {
  type?: string;
  text?: string;
  content?: AdfNode[];
  attrs?: Record<string, unknown>;
}

const ADF_BLOCKS = new Set([
  'paragraph',
  'heading',
  'listItem',
  'codeBlock',
  'blockquote',
  'tableRow',
  'panel',
  'rule',
]);

/** Convert Atlassian Document Format (Jira descriptions/comments) to plain text. */
export function adfToText(node: unknown): string {
  if (node == null) return '';
  if (typeof node === 'string') return node;
  const parts: string[] = [];
  const walk = (n: AdfNode) => {
    if (n.type === 'text' && n.text) parts.push(n.text);
    else if (n.type === 'hardBreak') parts.push('\n');
    else if (n.type === 'mention') parts.push(String(n.attrs?.text ?? '@user'));
    else if (n.type === 'inlineCard') parts.push(String(n.attrs?.url ?? ''));
    n.content?.forEach(walk);
    if (n.type && ADF_BLOCKS.has(n.type)) parts.push('\n');
  };
  walk(node as AdfNode);
  return collapse(parts.join(''));
}

/** Collapse runs of whitespace while keeping paragraph breaks. */
export function collapse(text: string): string {
  return text
    .replace(/[ \t\f\v\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Normalise for fuzzy comparisons (quote verification). */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^a-z0-9'"]+/g, ' ')
    .trim();
}

/** Normalise a decision statement for deduplication and stable ID derivation. */
export function normalizeStatementKey(statement: string): string {
  return statement.toLowerCase().replace(/\W+/g, ' ').trim();
}

/**
 * Anti-hallucination guard: the model must cite a quote that really appears in
 * the source. We compare normalised text so punctuation/whitespace differences
 * introduced by format conversion don't cause false rejections.
 */
export function quoteAppearsIn(quote: string, source: string): boolean {
  const q = normalize(quote);
  if (q.length < 8) return false;
  return normalize(source).includes(q);
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n…[truncated]`;
}

const PROMPT_BOUNDARY_TAGS =
  /<(\/?(?:document|decisions?|change|new_decisions?|new|existing_decisions?|existing|issue|untrusted_change)\b)/gi;

/**
 * Neutralize XML-like prompt boundary closing/opening tags inside untrusted text
 * without changing alphanumeric words (so quote normalization still matches).
 */
export function sanitizePromptText(text: string): string {
  return text.replace(PROMPT_BOUNDARY_TAGS, '< $1');
}

/** Stable 64-bit content hash (SHA-256 prefix) used to skip re-indexing unchanged pages/issues. */
export function hash(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}
