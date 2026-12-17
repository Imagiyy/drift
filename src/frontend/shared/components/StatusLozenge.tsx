import { Lozenge } from '@forge/react';
import type { DecisionStatus } from '../../../types/decision';

const APPEARANCE: Record<DecisionStatus, 'success' | 'moved' | 'default'> = {
  active: 'success',
  possibly_stale: 'moved',
  superseded: 'default',
};

const LABEL: Record<DecisionStatus, string> = {
  active: 'Active',
  possibly_stale: 'Possibly stale',
  superseded: 'Superseded',
};

export function StatusLozenge({ status = 'active' }: { status?: DecisionStatus }) {
  return <Lozenge appearance={APPEARANCE[status]}>{LABEL[status]}</Lozenge>;
}
