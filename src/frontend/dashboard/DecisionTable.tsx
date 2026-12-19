import { DynamicTable, Inline, Link, Lozenge, Select, Stack, Text, Textfield } from '@forge/react';
import { useState } from 'react';
import type { DashboardDecisionRow } from '../../handlers/resolvers/dashboard';
import { StatusLozenge } from '../shared/components/StatusLozenge';

const STATUS_OPTIONS = [
  { label: 'All statuses', value: 'all' },
  { label: 'Active', value: 'active' },
  { label: 'Possibly stale', value: 'possibly_stale' },
  { label: 'Superseded', value: 'superseded' },
];

export function DecisionTable({ decisions }: { decisions: DashboardDecisionRow[] }) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const q = query.trim().toLowerCase();
  const filtered = decisions.filter((d) => {
    if (statusFilter !== 'all' && d.status !== statusFilter) return false;
    if (!q) return true;
    const haystack = [
      d.statement,
      d.rationale,
      d.scope,
      d.quote,
      d.pageTitle,
      d.spaceKey,
      d.ownerName ?? '',
      d.teamName ?? '',
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });

  const head = {
    cells: [
      { key: 'decision', content: 'Decision', isSortable: true },
      { key: 'source', content: 'Source page', isSortable: true },
      { key: 'owner', content: 'Owner & team', isSortable: true },
      { key: 'status', content: 'Status', isSortable: true },
      { key: 'findings', content: 'Findings', isSortable: true },
    ],
  };

  const rows = filtered.map((d) => ({
    key: d.id,
    cells: [
      {
        key: d.statement,
        content: (
          <Stack space="space.050">
            <Text>{d.statement}</Text>
            {d.quote ? <Text>{`"${d.quote.slice(0, 140)}${d.quote.length > 140 ? '…' : ''}"`}</Text> : null}
          </Stack>
        ),
      },
      {
        key: d.pageTitle,
        content: (
          <Stack space="space.050">
            {d.pageUrl ? (
              <Link href={d.pageUrl} openNewTab>
                {d.pageTitle}
              </Link>
            ) : (
              <Text>{d.pageTitle}</Text>
            )}
            {d.spaceKey ? (
              <Inline>
                <Lozenge appearance="default">{d.spaceKey}</Lozenge>
              </Inline>
            ) : null}
          </Stack>
        ),
      },
      {
        key: d.ownerName ?? d.ownerAccountId ?? '',
        content: (
          <Stack space="space.050">
            <Text>{d.ownerName ?? d.ownerAccountId ?? 'Unassigned'}</Text>
            {d.teamName ? <Text>{d.teamName}</Text> : null}
          </Stack>
        ),
      },
      {
        key: d.status,
        content: <StatusLozenge status={d.status} />,
      },
      {
        key: d.openFindings,
        content: (
          <Inline space="space.050" shouldWrap>
            <Lozenge appearance={d.openFindings > 0 ? 'removed' : 'default'}>{`${d.openFindings} open`}</Lozenge>
            {d.dismissedFindings > 0 ? (
              <Lozenge appearance="inprogress">{`${d.dismissedFindings} dismissed`}</Lozenge>
            ) : null}
          </Inline>
        ),
      },
    ],
  }));

  return (
    <Stack space="space.150">
      <Inline space="space.150" alignBlock="center" shouldWrap>
        <Textfield
          name="search-decisions"
          placeholder="Search decisions, quotes, pages, scopes, or owners..."
          defaultValue=""
          onChange={(e) => setQuery(typeof e.target.value === 'string' ? e.target.value : '')}
        />
        <Select
          options={STATUS_OPTIONS}
          value={STATUS_OPTIONS.find((o) => o.value === statusFilter)}
          onChange={(opt) => {
            const val = (opt as { value?: string } | null)?.value;
            setStatusFilter(val || 'all');
          }}
        />
        <Text>{`Showing ${filtered.length} of ${decisions.length}`}</Text>
      </Inline>

      <DynamicTable
        head={head}
        rows={rows}
        rowsPerPage={15}
        defaultSortKey="findings"
        defaultSortOrder="DESC"
        emptyView={<Text>No decisions match your current search or filter.</Text>}
      />
    </Stack>
  );
}
