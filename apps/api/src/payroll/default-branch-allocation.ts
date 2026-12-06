export type AllocationSpan = {
  effectiveFrom: Date;
  effectiveTo: Date | null;
};

export type DefaultAllocationPlan =
  | { action: 'keep' }
  | {
      action: 'create';
      branchId: string;
      effectiveFrom: Date;
      weightBp: 10000;
    }
  | { action: 'reject'; message: string };

function covers(span: AllocationSpan, day: Date): boolean {
  return (
    span.effectiveFrom.getTime() <= day.getTime() &&
    (span.effectiveTo == null || span.effectiveTo.getTime() > day.getTime())
  );
}

function overlapsOpenEnd(span: AllocationSpan, day: Date): boolean {
  return span.effectiveTo == null || span.effectiveTo.getTime() > day.getTime();
}

/**
 * A new compensation version needs one non-overlapping allocation.
 * An allocation that already covers the start date is left unchanged.
 * Otherwise the school's real default branch receives 100% from that date.
 */
export function planDefaultBranchAllocation(input: {
  effectiveFrom: Date;
  existing: AllocationSpan[];
  defaultBranchId: string | null;
}): DefaultAllocationPlan {
  if (input.existing.some((span) => covers(span, input.effectiveFrom))) {
    return { action: 'keep' };
  }
  if (input.existing.some((span) => overlapsOpenEnd(span, input.effectiveFrom))) {
    return {
      action: 'reject',
      message:
        'A branch allocation overlaps this compensation date. Change that allocation before saving compensation.',
    };
  }
  if (!input.defaultBranchId) {
    return {
      action: 'reject',
      message:
        'This school has no default branch, so a payroll allocation cannot be created.',
    };
  }
  return {
    action: 'create',
    branchId: input.defaultBranchId,
    effectiveFrom: input.effectiveFrom,
    weightBp: 10000,
  };
}
