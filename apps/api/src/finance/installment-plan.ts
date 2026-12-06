export type InstallmentDraft = {
  number: number;
  amountCents: number;
  dueDate: Date;
};

/** One fee-level row when there is a single installment. Otherwise every part sums to the fee. */
export function buildInstallmentDrafts(
  amountDueCents: number,
  installmentCount: number,
  firstDueDate: Date,
): InstallmentDraft[] {
  if (installmentCount <= 1) return [];
  const perInstallment = Math.floor(amountDueCents / installmentCount);
  const remainder = amountDueCents - perInstallment * installmentCount;
  const drafts: InstallmentDraft[] = [];
  for (let i = 0; i < installmentCount; i++) {
    const dueDate = new Date(firstDueDate);
    dueDate.setMonth(dueDate.getMonth() + i);
    drafts.push({
      number: i + 1,
      amountCents: perInstallment + (i === installmentCount - 1 ? remainder : 0),
      dueDate,
    });
  }
  return drafts;
}

export function installmentCreationBlockReason(input: {
  feeLevelHoldCount: number;
  completedFeeLevelAllocationCount: number;
}): string | null {
  if (input.feeLevelHoldCount > 0) {
    return 'a fee with a fee-level hold cannot gain installments';
  }
  if (input.completedFeeLevelAllocationCount > 0) {
    return 'a fee with a completed fee-level allocation cannot gain installments';
  }
  return null;
}
