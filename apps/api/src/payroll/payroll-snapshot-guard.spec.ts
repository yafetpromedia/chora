import {
  assertHistoricalSnapshotsWritable,
  assertNoPrimarySnapshot,
  isPrimarySnapshotConflict,
} from './payroll-snapshot-guard';

describe('historical payroll snapshots', () => {
  it('allows a draft, calculated, or under-review run to be recalculated', () => {
    expect(() => assertHistoricalSnapshotsWritable('DRAFT')).not.toThrow();
    expect(() => assertHistoricalSnapshotsWritable('CALCULATED')).not.toThrow();
    expect(() => assertHistoricalSnapshotsWritable('UNDER_REVIEW')).not.toThrow();
  });

  it('rejects changes after approval, payment, or close', () => {
    for (const status of ['APPROVED', 'PAID', 'CLOSED']) {
      expect(() => assertHistoricalSnapshotsWritable(status)).toThrow(
        'Historical payroll snapshots cannot be changed',
      );
    }
  });
});

describe('primary payroll snapshots', () => {
  it('names the employee when a primary snapshot already covers the period', () => {
    expect(() => assertNoPrimarySnapshot(true, 'Ada Abebe')).toThrow(
      'A primary payroll snapshot already exists for Ada Abebe in this period',
    );
    expect(() => assertNoPrimarySnapshot(false, 'Ada Abebe')).not.toThrow();
  });

  it('recognizes the period unique conflict and ignores other database errors', () => {
    expect(
      isPrimarySnapshotConflict({
        code: 'P2002',
        meta: { target: ['payPeriodId', 'userId'] },
      }),
    ).toBe(true);
    expect(
      isPrimarySnapshotConflict({
        code: 'P2002',
        meta: { target: 'PayrollSnapshot_one_primary_pay' },
      }),
    ).toBe(true);
    expect(isPrimarySnapshotConflict({ code: 'P2003', meta: { target: ['payPeriodId'] } })).toBe(
      false,
    );
  });
});
