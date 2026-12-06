import { versionCoversDate } from '../finance/fee-balance';

export const PROTECTED_RUN_STATUSES = ['APPROVED', 'PAID', 'CLOSED'] as const;

export const HISTORY_LOCK_REASON =
  'Protected because an approved, paid, or closed payroll snapshot for this employee has no compensation source id, and this version covers that payroll period end. The snapshot was not linked or rewritten.';

export type UnsourcedSnapshot = {
  schoolId: string;
  userId: string;
  compensationId: string | null;
  runStatus: string;
  periodEnd: Date;
  basicCents: number;
  grossCents: number;
  netCents: number;
};

export type CompensationCandidate = {
  id: string;
  schoolId: string;
  userId: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
};

export type HistoryLock = {
  compensationId: string;
  reason: string;
};

/**
 * Freeze only a compensation version that covers the period end of an
 * unsourced protected snapshot for the same school and employee.
 * Snapshot rows are not rewritten and no source id is chosen for them.
 */
export function compensationVersionsToFreeze(
  snapshots: UnsourcedSnapshot[],
  compensations: CompensationCandidate[],
): HistoryLock[] {
  const locks = new Map<string, HistoryLock>();
  for (const snapshot of snapshots) {
    if (snapshot.compensationId != null) continue;
    if (
      !PROTECTED_RUN_STATUSES.includes(
        snapshot.runStatus as (typeof PROTECTED_RUN_STATUSES)[number],
      )
    ) {
      continue;
    }
    for (const compensation of compensations) {
      if (
        compensation.schoolId !== snapshot.schoolId ||
        compensation.userId !== snapshot.userId
      ) {
        continue;
      }
      if (
        !versionCoversDate(
          compensation.effectiveFrom,
          compensation.effectiveTo,
          snapshot.periodEnd,
        )
      ) {
        continue;
      }
      locks.set(compensation.id, {
        compensationId: compensation.id,
        reason: HISTORY_LOCK_REASON,
      });
    }
  }
  return [...locks.values()];
}

const PROTECTED_COMPENSATION_FIELDS = [
  'schoolId',
  'userId',
  'effectiveFrom',
  'basicAmountCents',
  'hourlyRateCents',
  'dailyRateCents',
  'payFrequency',
  'currency',
  'reason',
  'approvedById',
  'historyLockReason',
] as const;

export function assertHistoricalCompensationChange(input: {
  historyLocked: boolean;
  changedFields: string[];
}): void {
  if (!input.historyLocked) return;
  const blocked = input.changedFields.filter((field) =>
    (PROTECTED_COMPENSATION_FIELDS as readonly string[]).includes(field),
  );
  if (blocked.length > 0 || input.changedFields.includes('historyLocked')) {
    throw new Error('Protected historical compensation fields are immutable');
  }
  const allowed = input.changedFields.every((field) => field === 'effectiveTo');
  if (!allowed) {
    throw new Error('Protected historical compensation fields are immutable');
  }
}
