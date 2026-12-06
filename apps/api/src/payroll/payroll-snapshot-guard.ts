const RECALCULABLE = new Set(['DRAFT', 'CALCULATED', 'UNDER_REVIEW']);

/**
 * Draft recalculation may replace snapshots. Approved, paid, and closed runs
 * may not. This is the application boundary. A database trigger that rejects
 * UPDATE and DELETE of those snapshot rows needs a future migration.
 */
export function assertHistoricalSnapshotsWritable(status: string): void {
  if (!RECALCULABLE.has(status)) {
    throw new Error('Historical payroll snapshots cannot be changed');
  }
}

export function assertNoPrimarySnapshot(conflict: boolean, employeeName: string): void {
  if (!conflict) return;
  throw new Error(
    `A primary payroll snapshot already exists for ${employeeName} in this period`,
  );
}

export function isPrimarySnapshotConflict(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false;
  if ((error as { code?: string }).code !== 'P2002') return false;
  const target = (error as { meta?: { target?: unknown } }).meta?.target;
  const text = Array.isArray(target) ? target.join(' ') : String(target ?? '');
  if (text === '' || text === 'undefined') return true;
  return (
    text.includes('payPeriodId') ||
    text.includes('PayrollSnapshot_one_primary') ||
    text.includes('userId')
  );
}
