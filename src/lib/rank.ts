/**
 * Lightweight BM25 ranking used to pick candidate decisions for a change.
 *
 * Forge SQL has no vector search, and a team's decision log is small (hundreds,
 * not millions), so in-memory lexical ranking is fast, free, deterministic and
 * explainable. The LLM then does the semantic judgement on the top-k only.
 */

const STOPWORDS = new Set(
  (
    'the and for are but not you all any can had her was one our out day get has him his how man new now old see two way who ' +
    'did its let put say she too use that with have this will your from they know want been good much some time very when come ' +
    'here just like long make many over such take than them well were what into more only also should would could must about ' +
    'there their which while where these those then because being after before other each need needs using used issue task story'
  ).split(' '),
);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_.-]+/)
    .map((t) => t.replace(/^[.-]+|[.-]+$/g, ''))
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t) && !/^\d+$/.test(t));
}

export interface Rankable {
  id: string;
  text: string;
}

export function rank<T extends Rankable>(
  query: string,
  docs: T[],
  k: number,
  { k1 = 1.2, b = 0.75 } = {},
): Array<T & { score: number }> {
  const qTerms = [...new Set(tokenize(query))];
  if (qTerms.length === 0 || docs.length === 0) return [];

  const tokenized = docs.map((d) => tokenize(d.text));
  const avgLen = tokenized.reduce((s, t) => s + t.length, 0) / docs.length || 1;

  const df = new Map<string, number>();
  for (const toks of tokenized) {
    for (const t of new Set(toks)) df.set(t, (df.get(t) ?? 0) + 1);
  }

  const N = docs.length;
  const scored = docs.map((doc, i) => {
    const toks = tokenized[i]!;
    const tf = new Map<string, number>();
    for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);
    let score = 0;
    for (const term of qTerms) {
      const f = tf.get(term);
      if (!f) continue;
      const n = df.get(term) ?? 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * toks.length) / avgLen)));
    }
    return { ...doc, score };
  });

  return scored
    .filter((d) => d.score > 0)
    .sort((a, b2) => b2.score - a.score)
    .slice(0, k);
}
