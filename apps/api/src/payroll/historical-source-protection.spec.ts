import {
  assertHistoricalCompensationChange,
  compensationVersionsToFreeze,
  HISTORY_LOCK_REASON,
  type CompensationCandidate,
  type UnsourcedSnapshot,
} from './historical-source-protection';

const periodEnd = new Date('2026-01-31T00:00:00.000Z');
const from = new Date('2026-01-01T00:00:00.000Z');

function snapshot(overrides: Partial<UnsourcedSnapshot> = {}): UnsourcedSnapshot {
  return {
    schoolId: 'school-1',
    userId: 'user-1',
    compensationId: null,
    runStatus: 'APPROVED',
    periodEnd,
    basicCents: 100,
    grossCents: 120,
    netCents: 90,
    ...overrides,
  };
}

function compensation(
  overrides: Partial<CompensationCandidate> = {},
): CompensationCandidate {
  return {
    id: 'comp-1',
    schoolId: 'school-1',
    userId: 'user-1',
    effectiveFrom: from,
    effectiveTo: null,
    ...overrides,
  };
}

describe('historical payroll source protection', () => {
  it('freezes the version that covers an unsourced protected snapshot and records why', () => {
    const locks = compensationVersionsToFreeze([snapshot()], [compensation()]);
    expect(locks).toEqual([
      { compensationId: 'comp-1', reason: HISTORY_LOCK_REASON },
    ]);
  });

  it('does not change historical snapshot amounts or attach a source id', () => {
    const rows = [snapshot()];
    compensationVersionsToFreeze(rows, [compensation()]);
    expect(rows[0]).toMatchObject({
      compensationId: null,
      basicCents: 100,
      grossCents: 120,
      netCents: 90,
    });
  });

  it('leaves an unrelated employee editable', () => {
    const locks = compensationVersionsToFreeze(
      [snapshot()],
      [compensation(), compensation({ id: 'comp-other', userId: 'user-2' })],
    );
    expect(locks.map((lock) => lock.compensationId)).toEqual(['comp-1']);
  });

  it('does not freeze a calculated run or a snapshot that already has a source id', () => {
    const locks = compensationVersionsToFreeze(
      [
        snapshot({ runStatus: 'CALCULATED' }),
        snapshot({ compensationId: 'comp-1', runStatus: 'PAID' }),
      ],
      [compensation()],
    );
    expect(locks).toEqual([]);
  });

  it('blocks edits to a protected historical version and still allows closing it', () => {
    expect(() =>
      assertHistoricalCompensationChange({
        historyLocked: true,
        changedFields: ['basicAmountCents'],
      }),
    ).toThrow('immutable');
    expect(() =>
      assertHistoricalCompensationChange({
        historyLocked: true,
        changedFields: ['effectiveTo'],
      }),
    ).not.toThrow();
  });

  it('allows a successor that does not cover the historical period end', () => {
    const successor = compensation({
      id: 'comp-2',
      effectiveFrom: new Date('2026-02-01T00:00:00.000Z'),
    });
    const locked = compensation({
      effectiveTo: new Date('2026-02-01T00:00:00.000Z'),
    });
    const locks = compensationVersionsToFreeze([snapshot()], [locked, successor]);
    expect(locks.map((lock) => lock.compensationId)).toEqual(['comp-1']);
  });

  it('does not freeze compensation for a sourced snapshot under the normal rule', () => {
    expect(
      compensationVersionsToFreeze(
        [snapshot({ compensationId: 'comp-1', runStatus: 'CLOSED' })],
        [compensation()],
      ),
    ).toEqual([]);
  });
});
