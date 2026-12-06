import { BadRequestException } from '@nestjs/common';
import { PaymentBranchAttribution, Prisma } from '@prisma/client';
import { attributionForFees, availableCents } from './fee-balance';

type Db = Prisma.TransactionClient;

export async function lockStudentFees(tx: Db, ids: string[]): Promise<void> {
  const sorted = [...new Set(ids)].filter(Boolean).sort();
  if (sorted.length === 0) return;
  await tx.$queryRaw`SELECT id FROM "StudentFee" WHERE id IN (${Prisma.join(sorted)}) ORDER BY id FOR UPDATE`;
}

export async function lockInstallments(tx: Db, ids: string[]): Promise<void> {
  const sorted = [...new Set(ids)].filter(Boolean).sort();
  if (sorted.length === 0) return;
  await tx.$queryRaw`SELECT id FROM "FeeInstallment" WHERE id IN (${Prisma.join(sorted)}) ORDER BY id FOR UPDATE`;
}

export async function lockPayments(tx: Db, ids: string[]): Promise<void> {
  const sorted = [...new Set(ids)].filter(Boolean).sort();
  if (sorted.length === 0) return;
  await tx.$queryRaw`SELECT id FROM "Payment" WHERE id IN (${Prisma.join(sorted)}) ORDER BY id FOR UPDATE`;
}

export type HoldDraft = {
  studentFeeId: string;
  installmentId: string | null;
  amountCents: number;
  branchId: string | null;
};

type FeeRow = {
  id: string;
  schoolId: string;
  studentProfileId: string;
  branchId: string | null;
  amountDueCents: number;
  paidAmountCents: number;
  dueDate: Date;
  installments: Array<{
    id: string;
    amountCents: number;
    paidAmountCents: number;
    dueDate: Date;
    number: number;
  }>;
};

async function reservedMaps(tx: Db, feeIds: string[], exceptPaymentId?: string) {
  const byFee = new Map<string, number>();
  const byInstallment = new Map<string, number>();
  if (feeIds.length === 0) return { byFee, byInstallment };
  const holds = await tx.paymentFeeHold.findMany({
    where: {
      studentFeeId: { in: feeIds },
      ...(exceptPaymentId ? { paymentId: { not: exceptPaymentId } } : {}),
    },
    select: { studentFeeId: true, installmentId: true, amountCents: true },
  });
  for (const hold of holds) {
    byFee.set(hold.studentFeeId, (byFee.get(hold.studentFeeId) ?? 0) + hold.amountCents);
    if (hold.installmentId) {
      byInstallment.set(
        hold.installmentId,
        (byInstallment.get(hold.installmentId) ?? 0) + hold.amountCents,
      );
    }
  }
  return { byFee, byInstallment };
}

export async function planHoldsForAmount(
  tx: Db,
  schoolId: string,
  studentProfileId: string,
  amountCents: number,
): Promise<HoldDraft[]> {
  const feeIds = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "StudentFee"
    WHERE "schoolId" = ${schoolId}
      AND "studentProfileId" = ${studentProfileId}
    ORDER BY id
    FOR UPDATE
  `;
  if (feeIds.length > 0) {
    await tx.$queryRaw`
      SELECT id FROM "FeeInstallment"
      WHERE "studentFeeId" IN (${Prisma.join(feeIds.map((row) => row.id))})
      ORDER BY id
      FOR UPDATE
    `;
  }
  const locked = await tx.studentFee.findMany({
    where: { schoolId, studentProfileId },
    include: { installments: true },
    orderBy: { dueDate: 'asc' },
  });
  return draftHolds(locked, await reservedMaps(tx, locked.map((fee) => fee.id)), amountCents);
}

export function draftHolds(
  fees: FeeRow[],
  reserved: { byFee: Map<string, number>; byInstallment: Map<string, number> },
  amountCents: number,
): HoldDraft[] {
  const ordered = [...fees].sort(
    (a, b) => a.dueDate.getTime() - b.dueDate.getTime(),
  );
  let remaining = amountCents;
  const drafts: HoldDraft[] = [];
  for (const fee of ordered) {
    if (remaining <= 0) break;
    if (fee.installments.length > 0) {
      const installments = [...fee.installments].sort((a, b) => {
        const byDate = a.dueDate.getTime() - b.dueDate.getTime();
        return byDate !== 0 ? byDate : a.number - b.number;
      });
      for (const installment of installments) {
        if (remaining <= 0) break;
        const open = availableCents(
          installment.amountCents,
          installment.paidAmountCents,
          reserved.byInstallment.get(installment.id) ?? 0,
        );
        const take = Math.min(remaining, open);
        if (take > 0) {
          drafts.push({
            studentFeeId: fee.id,
            installmentId: installment.id,
            amountCents: take,
            branchId: fee.branchId,
          });
          remaining -= take;
        }
      }
    } else {
      const open = availableCents(
        fee.amountDueCents,
        fee.paidAmountCents,
        reserved.byFee.get(fee.id) ?? 0,
      );
      const take = Math.min(remaining, open);
      if (take > 0) {
        drafts.push({
          studentFeeId: fee.id,
          installmentId: null,
          amountCents: take,
          branchId: fee.branchId,
        });
        remaining -= take;
      }
    }
  }
  if (remaining > 0) {
    throw new BadRequestException(
      'Payment amount exceeds the available fee balance',
    );
  }
  if (drafts.length === 0) {
    throw new BadRequestException('No available fees to reserve');
  }
  return drafts;
}

export function attributionOfDrafts(drafts: HoldDraft[]) {
  try {
    return attributionForFees(drafts);
  } catch (error) {
    throw new BadRequestException(
      error instanceof Error ? error.message : 'Payment attribution is mixed',
    );
  }
}

export async function assertTargetsAvailable(
  tx: Db,
  schoolId: string,
  studentProfileId: string,
  targets: HoldDraft[],
  exceptPaymentId?: string,
): Promise<void> {
  const feeIds = targets.map((target) => target.studentFeeId);
  const fees = await tx.studentFee.findMany({
    where: { id: { in: feeIds }, schoolId, studentProfileId },
    include: { installments: true },
  });
  if (fees.length !== new Set(feeIds).size) {
    throw new BadRequestException(
      'Each allocation must belong to this student and school',
    );
  }
  const reserved = await reservedMaps(tx, feeIds, exceptPaymentId);
  const byId = new Map(fees.map((fee) => [fee.id, fee]));
  const askedFee = new Map<string, number>();
  const askedInstallment = new Map<string, number>();
  for (const target of targets) {
    const fee = byId.get(target.studentFeeId);
    if (!fee) {
      throw new BadRequestException('Fee not found for this student');
    }
    if (fee.installments.length > 0 && !target.installmentId) {
      throw new BadRequestException(
        'A fee with installments requires an installment allocation',
      );
    }
    if (fee.installments.length === 0 && target.installmentId) {
      throw new BadRequestException(
        'A fee without installments cannot take an installment allocation',
      );
    }
    if (target.installmentId) {
      const installment = fee.installments.find((row) => row.id === target.installmentId);
      if (!installment) {
        throw new BadRequestException('Installment does not belong to the fee');
      }
      askedInstallment.set(
        target.installmentId,
        (askedInstallment.get(target.installmentId) ?? 0) + target.amountCents,
      );
      const open = availableCents(
        installment.amountCents,
        installment.paidAmountCents,
        reserved.byInstallment.get(installment.id) ?? 0,
      );
      if ((askedInstallment.get(target.installmentId) ?? 0) > open) {
        throw new BadRequestException(
          'Allocation exceeds the available installment balance',
        );
      }
    }
    askedFee.set(
      target.studentFeeId,
      (askedFee.get(target.studentFeeId) ?? 0) + target.amountCents,
    );
    const open = availableCents(
      fee.amountDueCents,
      fee.paidAmountCents,
      reserved.byFee.get(fee.id) ?? 0,
    );
    if ((askedFee.get(target.studentFeeId) ?? 0) > open) {
      throw new BadRequestException('Allocation exceeds the available fee balance');
    }
  }
  attributionOfDrafts(
    targets.map((target) => ({
      ...target,
      branchId: byId.get(target.studentFeeId)?.branchId ?? null,
    })),
  );
}

export function paymentAttributionData(drafts: HoldDraft[]): {
  branchAttribution: PaymentBranchAttribution;
  branchId: string | null;
} {
  const choice = attributionOfDrafts(drafts);
  return {
    branchAttribution: choice.branchAttribution as PaymentBranchAttribution,
    branchId: choice.branchId,
  };
}
