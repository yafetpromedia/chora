import { versionCoversDate } from '../finance/fee-balance';
import { minutesToHourCents } from './money.util';

export type PayFrequencyName = 'MONTHLY' | 'WEEKLY' | 'HOURLY' | 'DAILY';

export type SnapshotSourceInput = {
  schoolId: string;
  userId: string;
  payFrequency: PayFrequencyName;
  basicCents: number;
  capturedBasicAmountCents: number | null;
  capturedHourlyRateCents: number | null;
  capturedDailyRateCents: number | null;
  capturedWorkedMinutes: number | null;
  capturedPayableDays: number | null;
  compensationId: string | null;
  compensationEffectiveFrom: Date | null;
  sourceAllocationId: string | null;
  sourceAllocationEffectiveFrom: Date | null;
  periodEnd: Date;
  employerCostCents: number;
  compensation: {
    id: string;
    schoolId: string;
    userId: string;
    payFrequency: PayFrequencyName;
    basicAmountCents: number;
    hourlyRateCents: number | null;
    dailyRateCents: number | null;
    effectiveFrom: Date;
    effectiveTo: Date | null;
  } | null;
  allocation: {
    id: string;
    schoolId: string;
    userId: string;
    effectiveFrom: Date;
  } | null;
  costAllocations: Array<{
    branchId: string;
    weightBp: number;
    employerCents: number;
  }>;
  allocationLines: Array<{ branchId: string; weightBp: number }>;
};

function sameInstant(left: Date | null, right: Date | null): boolean {
  if (left == null || right == null) return left === right;
  return left.getTime() === right.getTime();
}

/** Reject a snapshot whose captured inputs do not reproduce its basic pay. */
export function assertPayrollSnapshotSource(input: SnapshotSourceInput): void {
  const compensation = input.compensation;
  const allocation = input.allocation;
  if (!compensation || !allocation) {
    throw new Error(
      'Recalculate payroll before approval so each snapshot keeps its source version',
    );
  }
  if (
    compensation.schoolId !== input.schoolId ||
    compensation.userId !== input.userId ||
    compensation.id !== input.compensationId ||
    !sameInstant(input.compensationEffectiveFrom, compensation.effectiveFrom) ||
    compensation.payFrequency !== input.payFrequency
  ) {
    throw new Error('Snapshot compensation does not match the captured source');
  }
  if (
    !versionCoversDate(
      compensation.effectiveFrom,
      compensation.effectiveTo,
      input.periodEnd,
    )
  ) {
    throw new Error('Compensation version does not cover the payroll period');
  }
  if (
    allocation.schoolId !== input.schoolId ||
    allocation.userId !== input.userId ||
    allocation.id !== input.sourceAllocationId ||
    !sameInstant(input.sourceAllocationEffectiveFrom, allocation.effectiveFrom)
  ) {
    throw new Error('Snapshot allocation does not match the captured source');
  }

  if (
    input.capturedBasicAmountCents != null &&
    input.capturedBasicAmountCents !== compensation.basicAmountCents
  ) {
    throw new Error('Captured basic amount does not match the compensation source');
  }

  if (input.payFrequency === 'MONTHLY' || input.payFrequency === 'WEEKLY') {
    if (input.basicCents !== compensation.basicAmountCents) {
      throw new Error('Calculated basic amount does not match the compensation source');
    }
  } else if (input.payFrequency === 'HOURLY') {
    if (
      input.capturedHourlyRateCents == null ||
      input.capturedWorkedMinutes == null ||
      compensation.hourlyRateCents == null
    ) {
      throw new Error('Recalculate payroll so the hourly inputs are captured');
    }
    if (input.capturedHourlyRateCents !== compensation.hourlyRateCents) {
      throw new Error('Captured hourly rate does not match the compensation source');
    }
    const expected = minutesToHourCents(
      input.capturedWorkedMinutes,
      compensation.hourlyRateCents,
      10_000,
    );
    if (input.basicCents !== expected) {
      throw new Error('Calculated basic amount does not match the worked hours');
    }
  } else if (input.payFrequency === 'DAILY') {
    if (
      input.capturedDailyRateCents == null ||
      input.capturedPayableDays == null ||
      compensation.dailyRateCents == null
    ) {
      throw new Error('Recalculate payroll so the daily inputs are captured');
    }
    if (input.capturedDailyRateCents !== compensation.dailyRateCents) {
      throw new Error('Captured daily rate does not match the compensation source');
    }
    const expected = compensation.dailyRateCents * input.capturedPayableDays;
    if (input.basicCents !== expected) {
      throw new Error('Calculated basic amount does not match the worked days');
    }
  } else {
    throw new Error('Snapshot compensation does not match the captured source');
  }

  const copied = [...input.costAllocations].sort((a, b) =>
    a.branchId.localeCompare(b.branchId),
  );
  const source = [...input.allocationLines].sort((a, b) =>
    a.branchId.localeCompare(b.branchId),
  );
  if (
    copied.length !== source.length ||
    copied.some(
      (row, index) =>
        row.branchId !== source[index].branchId ||
        row.weightBp !== source[index].weightBp,
    )
  ) {
    throw new Error('Snapshot branch weights do not match the captured allocation');
  }
  const weight = copied.reduce((sum, row) => sum + row.weightBp, 0);
  const cents = copied.reduce((sum, row) => sum + row.employerCents, 0);
  if (weight !== 10000 || cents !== input.employerCostCents) {
    throw new Error('Snapshot employer cost does not match its copied allocations');
  }
}
