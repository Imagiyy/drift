import { storageToText } from './text';

/**
 * Split plain text into chunks of at most `maxChars`, preferring Markdown
 * heading boundaries, then paragraph breaks, then whitespace/hard cuts.
 */
export function chunkText(text: string, maxChars: number): string[] {
  const trimmed = text.trim();
  if (!trimmed || maxChars <= 0) return trimmed ? [trimmed] : [];
  if (trimmed.length <= maxChars) return [trimmed];

  // Split at markdown headings first if present, otherwise paragraphs.
  const headingParts = trimmed.split(/(?=^#{1,6}\s)/m).filter((s) => s.trim().length > 0);
  const units =
    headingParts.length > 1
      ? headingParts.flatMap((part) => (part.length <= maxChars ? [part.trim()] : splitByParagraphs(part, maxChars)))
      : splitByParagraphs(trimmed, maxChars);

  return packUnits(units, maxChars, '\n\n');
}

function splitByParagraphs(text: string, maxChars: number): string[] {
  const paras = text.split(/\n{2,}/).filter((p) => p.trim().length > 0);
  const out: string[] = [];
  for (const para of paras) {
    const p = para.trim();
    if (p.length <= maxChars) {
      out.push(p);
      continue;
    }
    // Fall back to line or character slices for giant single paragraphs.
    for (let i = 0; i < p.length; i += maxChars) {
      out.push(p.slice(i, i + maxChars).trim());
    }
  }
  return out;
}

function packUnits(units: string[], maxChars: number, sep: string): string[] {
  const chunks: string[] = [];
  let current = '';
  for (const unit of units) {
    const candidate = current ? `${current}${sep}${unit}` : unit;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) chunks.push(current);
      current = unit;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/**
 * Split Confluence storage HTML by heading tags (`<h1..h6>`), convert each
 * section to plain text, and pack sections into chunks <= `maxChars`.
 */
export function chunkStorage(storage: string, maxChars: number): string[] {
  const full = storageToText(storage);
  if (!full) return [];
  if (full.length <= maxChars) return [full];

  const htmlSections = storage.split(/(?=<h[1-6]\b[^>]*>)/i).filter((s) => s.trim().length > 0);
  const textSections = htmlSections
    .map((s) => storageToText(s))
    .filter((s) => s.length > 0)
    .flatMap((s) => (s.length <= maxChars ? [s] : chunkText(s, maxChars)));

  return textSections.length > 0 ? packUnits(textSections, maxChars, '\n\n') : chunkText(full, maxChars);
}

