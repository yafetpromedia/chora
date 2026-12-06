import { minutesToHourCents } from './money.util';
import {
  assertPayrollSnapshotSource,
  type SnapshotSourceInput,
} from './payroll-source';

const periodEnd = new Date('2026-01-31T00:00:00.000Z');
const from = new Date('2026-01-01T00:00:00.000Z');

function snapshot(
  overrides: Partial<SnapshotSourceInput> = {},
): SnapshotSourceInput {
  const compensation = {
    id: 'comp-1',
    schoolId: 'school-1',
    userId: 'user-1',
    payFrequency: 'MONTHLY' as const,
    basicAmountCents: 500_000,
    hourlyRateCents: 6_000,
    dailyRateCents: 20_000,
    effectiveFrom: from,
    effectiveTo: null,
  };
  return {
    schoolId: 'school-1',
    userId: 'user-1',
    payFrequency: 'MONTHLY',
    basicCents: 500_000,
    capturedBasicAmountCents: 500_000,
    capturedHourlyRateCents: 6_000,
    capturedDailyRateCents: 20_000,
    capturedWorkedMinutes: null,
    capturedPayableDays: null,
    compensationId: 'comp-1',
    compensationEffectiveFrom: from,
    sourceAllocationId: 'alloc-1',
    sourceAllocationEffectiveFrom: from,
    periodEnd,
    employerCostCents: 500_000,
    compensation,
    allocation: {
      id: 'alloc-1',
      schoolId: 'school-1',
      userId: 'user-1',
      effectiveFrom: from,
    },
    costAllocations: [
      { branchId: 'branch-1', weightBp: 10_000, employerCents: 500_000 },
    ],
    allocationLines: [{ branchId: 'branch-1', weightBp: 10_000 }],
    ...overrides,
  };
}

function approveIfValid(input: SnapshotSourceInput) {
  const run = { status: 'CALCULATED' };
  assertPayrollSnapshotSource(input);
  run.status = 'APPROVED';
  return run;
}

describe('payroll snapshot source approval', () => {
  it('approves a monthly snapshot that matches the captured basic amount', () => {
    expect(approveIfValid(snapshot()).status).toBe('APPROVED');
  });

  it('approves a weekly snapshot that matches the captured basic amount', () => {
    const row = snapshot();
    row.payFrequency = 'WEEKLY';
    row.compensation = { ...row.compensation!, payFrequency: 'WEEKLY' };
    expect(approveIfValid(row).status).toBe('APPROVED');
  });

  it('approves hourly pay from the captured rate and worked minutes', () => {
    const minutes = 120;
    const rate = 6_000;
    const row = snapshot({
      payFrequency: 'HOURLY',
      basicCents: minutesToHourCents(minutes, rate, 10_000),
      capturedWorkedMinutes: minutes,
      capturedHourlyRateCents: rate,
    });
    row.compensation = { ...row.compensation!, payFrequency: 'HOURLY' };
    expect(approveIfValid(row).status).toBe('APPROVED');
  });

  it('approves daily pay from the captured rate and payable days', () => {
    const days = 4;
    const rate = 20_000;
    const row = snapshot({
      payFrequency: 'DAILY',
      basicCents: rate * days,
      capturedPayableDays: days,
      capturedDailyRateCents: rate,
    });
    row.compensation = { ...row.compensation!, payFrequency: 'DAILY' };
    expect(approveIfValid(row).status).toBe('APPROVED');
  });

  it.each([
    ['hourly rate', (row: SnapshotSourceInput) => {
      row.payFrequency = 'HOURLY';
      row.compensation = { ...row.compensation!, payFrequency: 'HOURLY', hourlyRateCents: 9_000 };
      row.capturedHourlyRateCents = 6_000;
      row.capturedWorkedMinutes = 60;
      row.basicCents = minutesToHourCents(60, 6_000, 10_000);
    }, 'hourly rate'],
    ['daily rate', (row: SnapshotSourceInput) => {
      row.payFrequency = 'DAILY';
      row.compensation = { ...row.compensation!, payFrequency: 'DAILY', dailyRateCents: 30_000 };
      row.capturedDailyRateCents = 20_000;
      row.capturedPayableDays = 2;
      row.basicCents = 40_000;
    }, 'daily rate'],
    ['worked hours', (row: SnapshotSourceInput) => {
      row.payFrequency = 'HOURLY';
      row.compensation = { ...row.compensation!, payFrequency: 'HOURLY' };
      row.capturedWorkedMinutes = 30;
      row.basicCents = minutesToHourCents(120, 6_000, 10_000);
    }, 'worked hours'],
    ['worked days', (row: SnapshotSourceInput) => {
      row.payFrequency = 'DAILY';
      row.compensation = { ...row.compensation!, payFrequency: 'DAILY' };
      row.capturedPayableDays = 1;
      row.basicCents = 40_000;
    }, 'worked days'],
    ['calculated basic', (row: SnapshotSourceInput) => {
      row.basicCents = 1;
    }, 'Calculated basic'],
    ['source version', (row: SnapshotSourceInput) => {
      row.compensation = { ...row.compensation!, id: 'other-comp' };
    }, 'captured source'],
    ['period coverage', (row: SnapshotSourceInput) => {
      row.compensation = { ...row.compensation!, effectiveTo: periodEnd };
    }, 'does not cover'],
    ['employer cost', (row: SnapshotSourceInput) => {
      row.costAllocations = [
        { branchId: 'branch-1', weightBp: 10_000, employerCents: 1 },
      ];
    }, 'employer cost'],
  ])('rejects an incorrect %s without approving the run', (_name, mutate, message) => {
    const row = snapshot();
    mutate(row);
    const run = { status: 'CALCULATED' };
    expect(() => {
      assertPayrollSnapshotSource(row);
      run.status = 'APPROVED';
    }).toThrow(message);
    expect(run.status).toBe('CALCULATED');
  });
});
