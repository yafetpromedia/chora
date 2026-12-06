import { nextReceiptNumberFromExisting, receiptPrefix } from './receipt-number';

/**
 * Sequence rules only.
 * pg_advisory_xact_lock is not taken here. Two real sessions on a disposable
 * database are required before this can be called verified under concurrency.
 */
describe('receipt numbers', () => {
  const prefix = receiptPrefix(2026);

  it('starts at 00001 when the year has no receipts', () => {
    expect(nextReceiptNumberFromExisting(prefix, [])).toBe('C1-2026-00001');
  });

  it('continues after the highest existing number and keeps that number', () => {
    const existing = ['C1-2026-00004', 'C1-2026-00002'];
    expect(nextReceiptNumberFromExisting(prefix, existing)).toBe('C1-2026-00005');
    expect(existing).toEqual(['C1-2026-00004', 'C1-2026-00002']);
  });

  it('uses the global maximum when two schools share the prefix', () => {
    expect(
      nextReceiptNumberFromExisting(prefix, ['C1-2026-00003', 'C1-2026-00009']),
    ).toBe('C1-2026-00010');
  });

  it('ignores another year and a non-numeric suffix', () => {
    expect(
      nextReceiptNumberFromExisting(prefix, ['C1-2025-00099', 'C1-2026-DRAFT', 'C1-2026-00007']),
    ).toBe('C1-2026-00008');
  });
});
