import { planDefaultBranchAllocation } from './default-branch-allocation';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('default branch allocation', () => {
  it('creates a 100% allocation on the school default branch when none covers the date', () => {
    const plan = planDefaultBranchAllocation({
      effectiveFrom: day('2026-03-01'),
      existing: [
        { effectiveFrom: day('2025-01-01'), effectiveTo: day('2026-03-01') },
      ],
      defaultBranchId: 'br_main',
    });
    expect(plan).toEqual({
      action: 'create',
      branchId: 'br_main',
      effectiveFrom: day('2026-03-01'),
      weightBp: 10000,
    });
  });

  it('keeps a covering allocation and does not open a second one', () => {
    expect(
      planDefaultBranchAllocation({
        effectiveFrom: day('2026-04-01'),
        existing: [{ effectiveFrom: day('2026-01-01'), effectiveTo: null }],
        defaultBranchId: 'br_main',
      }),
    ).toEqual({ action: 'keep' });
  });

  it('rejects a future allocation that would overlap, and a missing default branch', () => {
    expect(
      planDefaultBranchAllocation({
        effectiveFrom: day('2026-01-01'),
        existing: [{ effectiveFrom: day('2026-06-01'), effectiveTo: null }],
        defaultBranchId: 'br_main',
      }).action,
    ).toBe('reject');
    expect(
      planDefaultBranchAllocation({
        effectiveFrom: day('2026-01-01'),
        existing: [],
        defaultBranchId: null,
      }),
    ).toMatchObject({ action: 'reject' });
  });
});
