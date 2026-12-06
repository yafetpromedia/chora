import {
  AbsenceDeductionMethod,
  PayFrequency,
  PayrollAdjustmentType,
  PayrollRunStatus,
} from '@prisma/client';
import { PayrollService } from './payroll.service';

/**
 * Scope: in-process sequencing only.
 * The two calls share a mutex taken at the service's FOR UPDATE query.
 * This does not open a PostgreSQL transaction, take a row lock, or prove
 * SELECT ... FOR UPDATE behavior. That coverage is
 * test/phase2g3-payroll-lock.spec.ts on disposable database chora_phase2g3_lock.
 */
function mutex() {
  let tail = Promise.resolve();
  return {
    acquire(): Promise<() => void> {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const turn = tail.then(() => release);
      tail = gate;
      return turn;
    },
  };
}

describe('payroll adjustment lock', () => {
  it('includes an adjustment committed before the locked read and keeps a later one for the next calculation', async () => {
    const lock = mutex();
    let releaseCalculate!: () => void;
    const continueCalculate = new Promise<void>((resolve) => {
      releaseCalculate = resolve;
    });
    let calculateIsWaiting!: () => void;
    const waiting = new Promise<void>((resolve) => {
      calculateIsWaiting = resolve;
    });
    let firstLock = true;
    let adjustmentEntered = false;
    let seq = 0;
    let findManySeq = 0;
    let adjustmentAcquiredSeq = 0;
    const adjustments: Array<{
      id: string;
      userId: string;
      type: PayrollAdjustmentType;
      amountCents: number;
      reason: string;
    }> = [
      {
        id: 'early',
        userId: 'emp',
        type: PayrollAdjustmentType.BONUS,
        amountCents: 2_500,
        reason: 'before lock',
      },
    ];
    let seenIds: string[] = [];
    let snapshotLines: Array<{ code: string; amountCents: number }> = [];
    const run: {
      id: string;
      schoolId: string;
      status: PayrollRunStatus;
      periodId: string;
      period: {
        id: string;
        label: string;
        startDate: Date;
        endDate: Date;
        payDate: Date;
      };
      snapshots: never[];
      adjustments: typeof adjustments;
    } = {
      id: 'run',
      schoolId: 'sch',
      status: PayrollRunStatus.DRAFT,
      periodId: 'per',
      period: {
        id: 'per',
        label: 'March',
        startDate: new Date('2026-03-01T00:00:00.000Z'),
        endDate: new Date('2026-03-31T00:00:00.000Z'),
        payDate: new Date('2026-03-31T00:00:00.000Z'),
      },
      snapshots: [],
      adjustments,
    };
    const employee = {
      id: 'emp',
      firstName: 'Ada',
      lastName: 'Lovelace',
      employeeProfile: {
        employeeCode: 'E1',
        hrDepartment: null,
        hrPosition: null,
        employmentStatus: 'ACTIVE',
      },
    };

    const txMethods = {
      payrollRun: {
        findFirst: async () => run,
        update: async ({ data }: { data: { status?: PayrollRunStatus } }) => {
          if (data.status) run.status = data.status;
          return run;
        },
      },
      payrollEmployeeSnapshot: {
        deleteMany: async () => ({ count: 0 }),
        findFirst: async () => null,
        create: async ({
          data,
        }: {
          data: { lines: { create: Array<{ code: string; amountCents: number }> } };
        }) => {
          snapshotLines = data.lines.create;
          return { id: 'snap' };
        },
      },
      payrollAdjustment: {
        findMany: async () => {
          findManySeq = ++seq;
          seenIds = adjustments.map((row) => row.id);
          return adjustments.map((row) => ({ ...row }));
        },
        create: async ({ data }: { data: { reason: string; amountCents: number; userId: string; type: PayrollAdjustmentType } }) => {
          const row = { id: 'late', ...data };
          adjustments.push(row);
          return row;
        },
      },
      employeeCompensation: {
        findFirst: async () => ({
          id: 'comp',
          payFrequency: PayFrequency.MONTHLY,
          basicAmountCents: 100_000,
          hourlyRateCents: null,
          dailyRateCents: null,
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          lines: [],
        }),
      },
      employeeBranchAllocation: {
        findFirst: async () => ({
          id: 'alloc',
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          lines: [{ branchId: 'br', weightBp: 10_000 }],
        }),
      },
      staffAttendanceRecord: { findMany: async () => [] },
      leaveRequest: { findMany: async () => [] },
      payrollCostAllocation: { createMany: async () => ({ count: 1 }) },
      payslip: { create: async () => ({ id: 'slip' }) },
      payrollPayment: { create: async () => ({ id: 'pay' }) },
      payrollAuditEvent: { create: async () => ({ id: 'audit' }) },
    };

    const prisma = {
      payrollRun: txMethods.payrollRun,
      payrollSettings: {
        upsert: async () => ({
          overtimeEnabled: false,
          overtimeApprovalRequired: false,
          overtimeMultiplierBp: 10_000,
          absenceDeductionMethod: AbsenceDeductionMethod.NO_DEDUCTION,
          workingDaysPerMonth: 22,
          absenceFixedDays: 30,
        }),
      },
      compensationComponent: { upsert: async () => ({}) },
      payrollRuleSet: { findFirst: async () => ({ id: 'rules' }) },
      user: {
        findMany: async () => [employee],
        findFirst: async () => ({ id: 'emp' }),
      },
      school: { findFirst: async () => ({ name: 'School', logoUrl: null, address: null, phone: null, email: null }) },
      $transaction: async (fn: (tx: typeof txMethods) => Promise<unknown>) => {
        let release: () => void = () => undefined;
        let holding = false;
        const tx = {
          ...txMethods,
          $queryRaw: async () => {
            if (holding) return;
            const mineIsFirst = firstLock;
            if (!mineIsFirst) adjustmentEntered = true;
            release = await lock.acquire();
            holding = true;
            const unlock = release;
            release = () => {
              holding = false;
              unlock();
            };
            if (!mineIsFirst) adjustmentAcquiredSeq = ++seq;
            if (mineIsFirst) {
              firstLock = false;
              calculateIsWaiting();
              await continueCalculate;
            }
          },
        };
        try {
          return await fn(tx);
        } finally {
          release();
        }
      },
    };

    const service = new PayrollService(prisma as never);
    const calculated = service.calculate('sch', 'actor', 'run');
    await waiting;
    const added = service.addAdjustment('sch', 'actor', 'run', {
      userId: 'emp',
      type: PayrollAdjustmentType.BONUS,
      amountCents: 9_999,
      reason: 'after lock',
    });
    for (let i = 0; i < 50 && !adjustmentEntered; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(adjustmentEntered).toBe(true);
    releaseCalculate();
    await Promise.all([calculated, added]);

    expect(findManySeq).toBeLessThan(adjustmentAcquiredSeq);
    expect(seenIds).toEqual(['early']);
    expect(snapshotLines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'ADJ_BONUS', amountCents: 2_500 }),
      ]),
    );
    expect(snapshotLines.some((line) => line.amountCents === 9_999)).toBe(false);
    expect(adjustments.map((row) => row.id)).toEqual(['early', 'late']);
    expect(run.status).toBe(PayrollRunStatus.CALCULATED);
  });
});
