import { availableCents, attributionForFees, branchIdForNewFee, largestRemainderCents, reminderAmountCents, unpaidCents, versionCoversDate } from './fee-balance';
import { draftHolds } from './payment-reservation';

describe('fee balance and holds', () => {
  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

  it('keeps holds out of unpaid and out of available', () => {
    expect(unpaidCents(10_000, 2_500)).toBe(7_500);
    expect(availableCents(10_000, 2_500, 3_000)).toBe(4_500);
  });

  it('quotes the available reminder amount and skips a fully reserved fee', () => {
    expect(reminderAmountCents(10_000, 2_500, 3_000)).toBe(4_500);
    expect(reminderAmountCents(10_000, 2_500, 7_500)).toBeNull();
    expect(reminderAmountCents(10_000, 10_000, 0)).toBeNull();
  });

  it('plans a fee-level hold and an installment hold without exceeding the remainder', () => {
    const fees = [
      {
        id: 'fee-open',
        schoolId: 's',
        studentProfileId: 'stu',
        branchId: null,
        amountDueCents: 5_000,
        paidAmountCents: 1_000,
        dueDate: day('2026-01-01'),
        installments: [],
      },
      {
        id: 'fee-inst',
        schoolId: 's',
        studentProfileId: 'stu',
        branchId: null,
        amountDueCents: 9_000,
        paidAmountCents: 0,
        dueDate: day('2026-02-01'),
        installments: [
          {
            id: 'inst-1',
            amountCents: 4_000,
            paidAmountCents: 1_000,
            dueDate: day('2026-02-01'),
            number: 1,
          },
          {
            id: 'inst-2',
            amountCents: 5_000,
            paidAmountCents: 0,
            dueDate: day('2026-03-01'),
            number: 2,
          },
        ],
      },
    ];
    const reserved = {
      byFee: new Map([['fee-open', 1_000]]),
      byInstallment: new Map([['inst-1', 500]]),
    };
    const drafts = draftHolds(fees, reserved, 7_000);
    expect(drafts).toEqual([
      {
        studentFeeId: 'fee-open',
        installmentId: null,
        amountCents: 3_000,
        branchId: null,
      },
      {
        studentFeeId: 'fee-inst',
        installmentId: 'inst-1',
        amountCents: 2_500,
        branchId: null,
      },
      {
        studentFeeId: 'fee-inst',
        installmentId: 'inst-2',
        amountCents: 1_500,
        branchId: null,
      },
    ]);
  });

  it('rejects a second reservation that exceeds what is still available', () => {
    expect(() =>
      draftHolds(
        [
          {
            id: 'fee',
            schoolId: 's',
            studentProfileId: 'stu',
            branchId: null,
            amountDueCents: 1_000,
            paidAmountCents: 0,
            dueDate: day('2026-01-01'),
            installments: [],
          },
        ],
        { byFee: new Map([['fee', 800]]), byInstallment: new Map() },
        300,
      ),
    ).toThrow('available fee balance');
  });

  it('rejects mixed branch attribution and accepts one branch or none', () => {
    expect(attributionForFees([{ branchId: null }, { branchId: null }])).toEqual({
      branchAttribution: 'UNATTRIBUTED',
      branchId: null,
    });
    expect(attributionForFees([{ branchId: 'north' }, { branchId: 'north' }])).toEqual({
      branchAttribution: 'BRANCH',
      branchId: 'north',
    });
    expect(() =>
      attributionForFees([{ branchId: null }, { branchId: 'north' }]),
    ).toThrow('same branch');
  });

  it('gives leftover employer cents to the largest remainder', () => {
    expect(
      largestRemainderCents(10, [
        { branchId: 'b', weightBp: 6000 },
        { branchId: 'a', weightBp: 4000 },
      ]),
    ).toEqual([
      { branchId: 'b', weightBp: 6000, employerCents: 6 },
      { branchId: 'a', weightBp: 4000, employerCents: 4 },
    ]);
    expect(
      largestRemainderCents(1, [
        { branchId: 'a', weightBp: 5000 },
        { branchId: 'b', weightBp: 5000 },
      ]).reduce((sum, row) => sum + row.employerCents, 0),
    ).toBe(1);
  });

  it('assigns a new fee to the school default branch only for a current enrollment', () => {
    const branch = { id: 'br_main', schoolId: 'sch_a', isDefault: true };
    const enrolled = { schoolId: 'sch_a', isCurrent: true };
    expect(
      branchIdForNewFee({
        schoolId: 'sch_a',
        currentEnrollment: enrolled,
        branches: [branch],
      }),
    ).toBe('br_main');
    expect(
      attributionForFees([{ branchId: 'br_main' }]),
    ).toEqual({ branchAttribution: 'BRANCH', branchId: 'br_main' });
  });

  it('leaves the fee unattributed when the student has no current enrollment', () => {
    expect(
      branchIdForNewFee({
        schoolId: 'sch_a',
        currentEnrollment: null,
        branches: [{ id: 'br_main', schoolId: 'sch_a', isDefault: true }],
      }),
    ).toBeNull();
    expect(
      branchIdForNewFee({
        schoolId: 'sch_a',
        currentEnrollment: { schoolId: 'sch_a', isCurrent: false },
        branches: [{ id: 'br_main', schoolId: 'sch_a', isDefault: true }],
      }),
    ).toBeNull();
  });

  it('ignores a branch from another school', () => {
    expect(
      branchIdForNewFee({
        schoolId: 'sch_a',
        currentEnrollment: { schoolId: 'sch_a', isCurrent: true },
        branches: [{ id: 'br_other', schoolId: 'sch_b', isDefault: true }],
      }),
    ).toBeNull();
    expect(
      branchIdForNewFee({
        schoolId: 'sch_a',
        currentEnrollment: { schoolId: 'sch_b', isCurrent: true },
        branches: [{ id: 'br_main', schoolId: 'sch_a', isDefault: true }],
      }),
    ).toBeNull();
  });

  it('follows a changed current enrollment and does not keep a previous one', () => {
    const branches = [{ id: 'br_main', schoolId: 'sch_a', isDefault: true }];
    expect(
      branchIdForNewFee({
        schoolId: 'sch_a',
        currentEnrollment: { schoolId: 'sch_a', isCurrent: false },
        branches,
      }),
    ).toBeNull();
    expect(
      branchIdForNewFee({
        schoolId: 'sch_a',
        currentEnrollment: { schoolId: 'sch_a', isCurrent: true },
        branches,
      }),
    ).toBe('br_main');
  });

  it('does not pick a branch when the school has no single default', () => {
    const enrolled = { schoolId: 'sch_a', isCurrent: true };
    expect(
      branchIdForNewFee({ schoolId: 'sch_a', currentEnrollment: enrolled, branches: [] }),
    ).toBeNull();
    expect(
      branchIdForNewFee({
        schoolId: 'sch_a',
        currentEnrollment: enrolled,
        branches: [
          { id: 'br_a', schoolId: 'sch_a', isDefault: true },
          { id: 'br_b', schoolId: 'sch_a', isDefault: true },
        ],
      }),
    ).toBeNull();
  });

  it('uses an exclusive effective end', () => {
    const start = day('2026-01-01');
    const end = day('2026-04-01');
    expect(versionCoversDate(start, end, day('2026-03-31'))).toBe(true);
    expect(versionCoversDate(start, end, day('2026-04-01'))).toBe(false);
    expect(versionCoversDate(start, null, day('2026-12-01'))).toBe(true);
  });
});
