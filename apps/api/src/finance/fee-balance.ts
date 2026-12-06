/** Completed collections stay in paidAmountCents. Holds are reserved, not revenue. */

export function unpaidCents(amountDueCents: number, paidAmountCents: number): number {
  return amountDueCents - paidAmountCents;
}

export function availableCents(
  amountDueCents: number,
  paidAmountCents: number,
  reservedCents: number,
): number {
  return unpaidCents(amountDueCents, paidAmountCents) - reservedCents;
}

/** Reminder quote. Holds reduce what can still be paid and are not revenue. */
export function reminderAmountCents(
  amountDueCents: number,
  paidAmountCents: number,
  reservedCents: number,
): number | null {
  const available = availableCents(amountDueCents, paidAmountCents, reservedCents);
  return available > 0 ? available : null;
}

export type BranchAttributionChoice = {
  branchAttribution: 'UNATTRIBUTED' | 'BRANCH';
  branchId: string | null;
};

/** Fees on one receipt are all unattributed, or all on the same branch. */
export function attributionForFees(
  fees: Array<{ branchId: string | null }>,
): BranchAttributionChoice {
  if (fees.length === 0) {
    throw new Error('A payment needs at least one fee');
  }
  const ids = new Set(fees.map((fee) => fee.branchId));
  if (ids.size !== 1) {
    throw new Error(
      'Payment fees must all be unattributed or all on the same branch',
    );
  }
  const branchId = fees[0].branchId;
  if (branchId == null) {
    return { branchAttribution: 'UNATTRIBUTED', branchId: null };
  }
  return { branchAttribution: 'BRANCH', branchId };
}

export function largestRemainderCents(
  totalCents: number,
  weights: Array<{ branchId: string; weightBp: number }>,
): Array<{ branchId: string; weightBp: number; employerCents: number }> {
  if (weights.length === 0) {
    throw new Error('A cost allocation needs at least one branch');
  }
  const weightTotal = weights.reduce((sum, row) => sum + row.weightBp, 0);
  if (weightTotal !== 10000) {
    throw new Error('Branch weights must sum to 10000');
  }
  const rows = weights.map((row) => {
    const cents = Math.floor((totalCents * row.weightBp) / 10000);
    const remainder = (totalCents * row.weightBp) % 10000;
    return { ...row, employerCents: cents, remainder };
  });
  let left = totalCents - rows.reduce((sum, row) => sum + row.employerCents, 0);
  const order = [...rows].sort((a, b) => {
    if (b.remainder !== a.remainder) return b.remainder - a.remainder;
    return a.branchId < b.branchId ? -1 : a.branchId > b.branchId ? 1 : 0;
  });
  for (const row of order) {
    if (left <= 0) break;
    row.employerCents += 1;
    left -= 1;
  }
  return rows.map(({ branchId, weightBp, employerCents }) => ({
    branchId,
    weightBp,
    employerCents,
  }));
}

/** Exclusive effectiveTo: the first day the version does not apply. */
export function versionCoversDate(
  effectiveFrom: Date,
  effectiveTo: Date | null,
  asOf: Date,
): boolean {
  return effectiveFrom <= asOf && (effectiveTo == null || effectiveTo > asOf);
}

export type CurrentEnrollmentRef = {
  schoolId: string;
  isCurrent: boolean;
};

export type SchoolBranchRef = {
  id: string;
  schoolId: string;
  isDefault: boolean;
};

/**
 * Branch for a fee created now.
 * Uses only the student's current enrollment in this school and that school's
 * single default branch. Past enrollments are ignored. A branch from another
 * school is ignored. No enrollment, or more than one default branch, leaves
 * the fee unattributed.
 */
export function branchIdForNewFee(input: {
  schoolId: string;
  currentEnrollment: CurrentEnrollmentRef | null;
  branches: readonly SchoolBranchRef[];
}): string | null {
  const enrollment = input.currentEnrollment;
  if (!enrollment || !enrollment.isCurrent || enrollment.schoolId !== input.schoolId) {
    return null;
  }
  const defaults = input.branches.filter(
    (branch) => branch.isDefault && branch.schoolId === input.schoolId,
  );
  if (defaults.length !== 1) return null;
  return defaults[0].id;
}

export function lastCoveredDay(effectiveTo: Date | null): string | null {
  if (!effectiveTo) return null;
  const day = new Date(effectiveTo);
  day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
}
