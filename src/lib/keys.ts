const JIRA_KEY_RE = /\b([A-Z][A-Z0-9_]{1,15}-[0-9]+)\b/g;

// Common technical identifiers that look like PROJECT-123 but are never Jira keys.
const NON_JIRA_PREFIXES = new Set([
  'ADR',
  'RFC',
  'CVE',
  'CWE',
  'ISO',
  'UTF',
  'SHA',
  'MD',
  'AES',
  'RSA',
  'TLS',
  'SSL',
  'HTTP',
  'ERR',
  'EXIT',
  'PR',
]);

/**
 * Extract unique Jira issue keys (e.g. `PAY-12`) from PR titles, branch names,
 * descriptions, or commit messages. Optionally restrict to known project keys.
 */
export function extractJiraKeys(inputs: Array<string | undefined | null>, allowedProjects?: string[]): string[] {
  const allowed = allowedProjects?.length ? new Set(allowedProjects.map((p) => p.toUpperCase())) : undefined;
  const seen = new Set<string>();
  const out: string[] = [];

  for (const input of inputs) {
    if (!input) continue;
    const upper = input.toUpperCase();
    for (const match of upper.matchAll(JIRA_KEY_RE)) {
      const key = match[1];
      if (!key) continue;
      const prefix = key.split('-')[0] ?? '';
      if (allowed ? !allowed.has(prefix) : NON_JIRA_PREFIXES.has(prefix)) continue;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(key);
    }
  }

  return out;
}

