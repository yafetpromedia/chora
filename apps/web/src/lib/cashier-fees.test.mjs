import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectableCashierFees } from './cashier-fees.ts';

test('collects only a positive available balance and shows paid and reserved', () => {
  const fees = collectableCashierFees([
    {
      id: 'open',
      label: 'Tuition',
      paidAmountCents: 1_000,
      reservedCents: 2_000,
      availableCents: 7_000,
    },
    {
      id: 'held',
      label: 'Transport',
      paidAmountCents: 0,
      reservedCents: 5_000,
      availableCents: 0,
    },
    {
      id: 'missing',
      label: 'Lab',
      paidAmountCents: 0,
      availableCents: null,
    },
  ]);
  assert.deepEqual(fees, [
    {
      id: 'open',
      label: 'Tuition',
      paidCents: 1_000,
      reservedCents: 2_000,
      availableCents: 7_000,
    },
  ]);
});
