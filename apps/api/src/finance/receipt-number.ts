import { Prisma } from '@prisma/client';

/** Receipt numbers are unique across schools, so allocation is global for the year prefix. */
export function receiptPrefix(year: number): string {
  return `C1-${year}-`;
}

/**
 * Next receipt in the existing sequence. Numbers already stored are left unchanged.
 * A missing or non-numeric suffix does not move the sequence.
 */
export function nextReceiptNumberFromExisting(
  prefix: string,
  receiptNumbers: readonly string[],
): string {
  let max = 0;
  for (const receipt of receiptNumbers) {
    if (!receipt.startsWith(prefix)) continue;
    const suffix = receipt.slice(prefix.length);
    if (!/^\d+$/.test(suffix)) continue;
    const seq = Number.parseInt(suffix, 10);
    if (seq > max) max = seq;
  }
  return `${prefix}${String(max + 1).padStart(5, '0')}`;
}

/**
 * Serializes receipt allocation for this transaction.
 * The lock ends when the transaction commits or rolls back, so a failed insert
 * does not consume a number.
 *
 * Database-level concurrency was not executed in unit tests. A disposable
 * PostgreSQL check has to take this lock on two sessions and insert two payments.
 */
export async function lockReceiptAllocation(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('chora-receipt'), hashtext('global'))`;
}

export async function allocateReceiptNumber(
  tx: Prisma.TransactionClient,
  year = new Date().getFullYear(),
): Promise<string> {
  await lockReceiptAllocation(tx);
  const prefix = receiptPrefix(year);
  const rows = await tx.payment.findMany({
    where: { receiptNumber: { startsWith: prefix } },
    select: { receiptNumber: true },
  });
  return nextReceiptNumberFromExisting(
    prefix,
    rows.map((row) => row.receiptNumber),
  );
}
