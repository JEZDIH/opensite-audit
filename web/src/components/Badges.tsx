import type { CheckStatus, Severity } from '../api';
import { SEVERITY_HELP, SEVERITY_LABEL, STATUS_HELP, STATUS_LABEL } from '../format';
import { Alert, Check, InfoIcon, Minus, XCircle } from './Icons';

export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <span className={`badge sev-${severity}`} title={SEVERITY_HELP[severity]}>
      {SEVERITY_LABEL[severity]}
    </span>
  );
}

const STATUS_ICON = { pass: Check, fail: XCircle, warn: Alert, info: InfoIcon, error: Alert, skipped: Minus } as const;

export function StatusBadge({ status }: { status: CheckStatus }) {
  const Icon = STATUS_ICON[status];
  return (
    <span className={`st st-${status}`} title={STATUS_HELP[status]}>
      <Icon />
      {STATUS_LABEL[status]}
    </span>
  );
}
