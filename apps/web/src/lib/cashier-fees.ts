export type CashierFeeInput = {
  id: string;
  label: string;
  paidAmountCents: number;
  reservedCents?: number;
  availableCents?: number | null;
};

export type CollectableCashierFee = {
  id: string;
  label: string;
  paidCents: number;
  reservedCents: number;
  availableCents: number;
};

/** Fees the cashier may collect. Missing availableCents is not treated as unpaid. */
export function collectableCashierFees(fees: CashierFeeInput[]): CollectableCashierFee[] {
  const collectable: CollectableCashierFee[] = [];
  for (const fee of fees) {
    if (typeof fee.availableCents !== 'number' || fee.availableCents <= 0) continue;
    collectable.push({
      id: fee.id,
      label: fee.label,
      paidCents: fee.paidAmountCents,
      reservedCents: fee.reservedCents ?? 0,
      availableCents: fee.availableCents,
    });
  }
  return collectable;
}
