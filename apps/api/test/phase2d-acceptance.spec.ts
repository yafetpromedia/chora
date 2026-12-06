import { BadRequestException } from '@nestjs/common';
import { FinanceService } from '../src/finance/finance.service';
import { minutesToHourCents } from '../src/payroll/money.util';
import { PayrollService } from '../src/payroll/payroll.service';
import {
  PayFrequency,
  PaymentMethod,
  PaymentStatus,
  PayrollRunStatus,
  PrismaClient,
  UserRole,
} from '@prisma/client';

const catalogUrl = disposableUrl('PHASE2D_CATALOG_URL', 'chora_phase2d_catalog');
const historyUrl = disposableUrl('PHASE2D_HISTORY_URL', 'chora_phase2d_history');
const acceptUrl = disposableUrl('PHASE2D_ACCEPT_URL', 'chora_phase2d_accept');

function disposableUrl(name: string, database: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  const parsed = new URL(value);
  if (!['127.0.0.1', 'localhost'].includes(parsed.hostname)) {
    throw new Error(`${name} is not restricted to localhost`);
  }
  if (parsed.port !== '5435') throw new Error(`${name} is not port 5435`);
  if (parsed.pathname !== `/${database}`) {
    throw new Error(`${name} is not ${database}`);
  }
  if (value.toLowerCase().includes('edu_os')) {
    throw new Error(`${name} points at the application database`);
  }
  return value;
}

function clientFor(url: string) {
  return new PrismaClient({ datasources: { db: { url } } });
}

async function assertCluster(prisma: PrismaClient, database: string) {
  const rows = await prisma.$queryRaw<
    Array<{ db: string; port: number; dir: string }>
  >`SELECT current_database() AS db, inet_server_port() AS port, current_setting('data_directory') AS dir`;
  const row = rows[0];
  if (
    row.db !== database ||
    Number(row.port) !== 5435 ||
    !String(row.dir).includes('chora-phase2d-pg')
  ) {
    throw new Error(`refusing connection db=${row.db} port=${row.port} dir=${row.dir}`);
  }
}

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('phase 2d disposable acceptance', () => {
  const catalog = clientFor(catalogUrl);
  const history = clientFor(historyUrl);
  const accept = clientFor(acceptUrl);

  afterAll(async () => {
    await catalog.$disconnect();
    await history.$disconnect();
    await accept.$disconnect();
  });

  it('keeps phase 2a and phase 2c database objects after the full migration', async () => {
    await assertCluster(catalog, 'chora_phase2d_catalog');
    const migrations = await catalog.$queryRaw<
      Array<{ migration_name: string; finished_at: Date | null; rolled_back_at: Date | null }>
    >`SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations ORDER BY started_at`;
    expect(migrations.every((row) => row.finished_at && !row.rolled_back_at)).toBe(true);
    const names = migrations.map((row) => row.migration_name);
    expect(names).toContain('20261205185900_finance_payroll_preconditions');
    expect(names).toContain('20261205190000_finance_payroll_foundation');
    expect(names).toContain('20261205210000_phase2c_integrity');
    expect(names).toContain('20261205223000_phase2d_history_lock_bound');
    expect(names.at(-1)).toBe('20261205223000_phase2d_history_lock_bound');

    const columns = await catalog.$queryRaw<Array<{ table_name: string; column_name: string }>>`
      SELECT table_name, column_name
      FROM information_schema.columns
      WHERE (table_name = 'EmployeeCompensation' AND column_name IN ('historyLocked', 'historyLockReason'))
         OR (table_name = 'PayrollEmployeeSnapshot' AND column_name IN (
           'capturedBasicAmountCents', 'capturedHourlyRateCents', 'capturedDailyRateCents',
           'capturedWorkedMinutes', 'capturedPayableDays'
         ))
    `;
    expect(columns).toHaveLength(7);

    const objects = await catalog.$queryRaw<Array<{ name: string }>>`
      SELECT extname AS name FROM pg_extension WHERE extname = 'btree_gist'
      UNION ALL
      SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgname IN (
        'payment_fee_hold_target', 'payment_allocation_target', 'payment_state_on_payment',
        'payment_state_on_hold', 'payment_state_on_allocation', 'fee_capacity_on_hold',
        'compensation_version_guard', 'compensation_line_guard', 'allocation_version_guard',
        'allocation_line_guard', 'fee_installment_rejects_fee_level_reservation',
        'compensation_contiguity', 'allocation_contiguity', 'allocation_weight_sum'
      )
      UNION ALL
      SELECT indexname FROM pg_indexes WHERE indexname IN (
        'Branch_one_default', 'PaymentFeeHold_fee_level', 'PaymentFeeHold_installment_level',
        'PayrollSnapshot_one_primary_pay', 'Payment_chapa_provider_reference_key'
      )
      UNION ALL
      SELECT conname FROM pg_constraint WHERE conname IN (
        'EmployeeCompensation_no_overlap', 'EmployeeBranchAllocation_no_overlap'
      )
      UNION ALL
      SELECT proname FROM pg_proc WHERE proname IN (
        'snapshot_refs_source', 'max_snapshot_period_end', 'guard_compensation_version',
        'reject_installment_after_fee_level_reservation', 'unsourced_protected_period_end',
        'enforce_payment_reservation_state', 'enforce_hold_target'
      )
    `;
    expect(new Set(objects.map((row) => row.name)).size).toBe(1 + 14 + 5 + 2 + 7);

    const guard = await catalog.$queryRaw<Array<{ def: string }>>`
      SELECT pg_get_functiondef(oid) AS def
      FROM pg_proc
      WHERE proname = 'guard_compensation_version'
    `;
    expect(guard[0].def).toContain('compensation source is unknown');

    const seeded = await catalog.payrollEmployeeSnapshot.findUnique({
      where: { id: 'snap_1' },
    });
    expect(seeded).toMatchObject({
      compensationId: 'comp_1',
      basicCents: 500000,
      grossCents: 500000,
      netCents: 500000,
    });
  });

  it('freezes only the compensation version that covers an unsourced protected period', async () => {
    await assertCluster(history, 'chora_phase2d_history');
    const snap = await history.payrollEmployeeSnapshot.findUnique({
      where: { id: 'snap_h' },
      include: { run: true },
    });
    expect(snap).toMatchObject({
      compensationId: null,
      sourceAllocationId: null,
      basicCents: 222000,
      grossCents: 333000,
      deductionCents: 10000,
      netCents: 323000,
    });
    expect(snap?.run.status).toBe(PayrollRunStatus.APPROVED);

    const cover = await history.employeeCompensation.findUnique({ where: { id: 'comp_cover' } });
    const before = await history.employeeCompensation.findUnique({ where: { id: 'comp_before' } });
    const other = await history.employeeCompensation.findUnique({ where: { id: 'comp_other' } });
    expect(cover?.historyLocked).toBe(true);
    expect(cover?.historyLockReason).toContain('no compensation source id');
    expect(cover?.basicAmountCents).toBe(111000);
    expect(before?.historyLocked).toBe(false);
    expect(other?.historyLocked).toBe(false);
  });

  it('rejects an early close and still allows a successor after the protected period', async () => {
    await assertCluster(history, 'chora_phase2d_history');
    const payroll = new PayrollService(history as never);
    await expect(
      history.employeeCompensation.update({
        where: { id: 'comp_cover' },
        data: { basicAmountCents: 1 },
      }),
    ).rejects.toThrow(/immutable/);
    const untouched = await history.employeeCompensation.findUnique({ where: { id: 'comp_cover' } });
    expect(untouched?.basicAmountCents).toBe(111000);

    await history.employeeCompensation.update({
      where: { id: 'comp_other' },
      data: { basicAmountCents: 445000 },
    });

    await expect(
      payroll.createCompensation('sch_h', 'usr_h', 'usr_h', {
        payFrequency: PayFrequency.MONTHLY,
        basicAmountCents: 150000,
        effectiveFrom: '2026-01-15',
        reason: 'too early',
      } as never),
    ).rejects.toThrow(/compensation source is unknown/);
    const stillOpen = await history.employeeCompensation.findUnique({ where: { id: 'comp_cover' } });
    expect(stillOpen?.effectiveTo).toBeNull();

    const successor = await payroll.createCompensation('sch_h', 'usr_h', 'usr_h', {
      payFrequency: PayFrequency.MONTHLY,
      basicAmountCents: 150000,
      effectiveFrom: '2026-02-01',
      reason: 'successor after the protected period',
    } as never);
    expect(successor.historyLocked).toBe(false);
    expect(successor.effectiveFrom.toISOString().slice(0, 10)).toBe('2026-02-01');
    const closed = await history.employeeCompensation.findUnique({ where: { id: 'comp_cover' } });
    expect(closed?.effectiveTo?.toISOString().slice(0, 10)).toBe('2026-02-01');
    expect(closed?.basicAmountCents).toBe(111000);
    const snap = await history.payrollEmployeeSnapshot.findUnique({ where: { id: 'snap_h' } });
    expect(snap).toMatchObject({
      compensationId: null,
      basicCents: 222000,
      grossCents: 333000,
      netCents: 323000,
    });
    expect((await history.payrollRun.findUnique({ where: { id: 'run_h' } }))?.status).toBe(
      PayrollRunStatus.APPROVED,
    );
  });

  it('approves each pay frequency and rejects inconsistent hourly inputs', async () => {
    await assertCluster(accept, 'chora_phase2d_accept');
    await accept.$transaction(async (tx) => {
      await tx.school.create({
        data: { id: 'sch_pay', name: 'Payroll', slug: 'pay-school', joinCode: 'join-pay' },
      });
      await tx.branch.create({
        data: { id: 'br_pay', schoolId: 'sch_pay', name: 'Main', code: 'MAIN', isDefault: true },
      });
    });
    const payroll = new PayrollService(accept as never);
    const cases = [
      {
        key: 'month',
        frequency: PayFrequency.MONTHLY,
        basic: 500000,
        captured: {},
      },
      {
        key: 'week',
        frequency: PayFrequency.WEEKLY,
        basic: 125000,
        captured: {},
      },
      {
        key: 'hour',
        frequency: PayFrequency.HOURLY,
        basic: minutesToHourCents(120, 6000, 10000),
        captured: { capturedHourlyRateCents: 6000, capturedWorkedMinutes: 120 },
      },
      {
        key: 'day',
        frequency: PayFrequency.DAILY,
        basic: 80000,
        captured: { capturedDailyRateCents: 20000, capturedPayableDays: 4 },
      },
    ];
    for (const [index, item] of cases.entries()) {
      const end = day(`2026-03-${String(index + 1).padStart(2, '0')}`);
      const runId = await seedCalculatedRun(accept, item.key, item.frequency, item.basic, end, item.captured);
      const approved = await payroll.approve('sch_pay', `usr_${item.key}`, runId);
      expect(approved.status).toBe(PayrollRunStatus.APPROVED);
    }

    const badId = await seedCalculatedRun(
      accept,
      'bad',
      PayFrequency.HOURLY,
      minutesToHourCents(120, 6000, 10000),
      day('2026-03-05'),
      { capturedHourlyRateCents: 6000, capturedWorkedMinutes: 120 },
    );
    await accept.payrollEmployeeSnapshot.updateMany({
      where: { runId: badId },
      data: { capturedWorkedMinutes: 30 },
    });
    await expect(payroll.approve('sch_pay', 'usr_bad', badId)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect((await accept.payrollRun.findUnique({ where: { id: badId } }))?.status).toBe(
      PayrollRunStatus.CALCULATED,
    );
  });

  it('rolls back a predecessor close when the successor insert fails', async () => {
    await assertCluster(accept, 'chora_phase2d_accept');
    await accept.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION phase2d_fail_successor() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.reason = 'fail-successor' THEN
          RAISE EXCEPTION 'phase2d successor insert failed';
        END IF;
        RETURN NEW;
      END $$
    `);
    await accept.$executeRawUnsafe(`
      CREATE TRIGGER phase2d_fail_successor
      BEFORE INSERT ON "EmployeeCompensation"
      FOR EACH ROW EXECUTE FUNCTION phase2d_fail_successor()
    `);
    try {
      await accept.user.create({
        data: {
          id: 'usr_fail',
          schoolId: 'sch_pay',
          role: UserRole.staff,
          username: 'fail-emp',
          email: 'fail-emp@phase2d.local',
          firstName: 'Fail',
          lastName: 'Emp',
          passwordHash: 'x',
        },
      });
      const payroll = new PayrollService(accept as never);
      await payroll.createCompensation('sch_pay', 'usr_fail', 'usr_fail', {
        payFrequency: PayFrequency.MONTHLY,
        basicAmountCents: 1000,
        effectiveFrom: '2026-01-01',
        reason: 'open version',
      } as never);
      await expect(
        payroll.createCompensation('sch_pay', 'usr_fail', 'usr_fail', {
          payFrequency: PayFrequency.MONTHLY,
          basicAmountCents: 2000,
          effectiveFrom: '2026-04-01',
          reason: 'fail-successor',
        } as never),
      ).rejects.toThrow(/successor insert failed/);
      const rows = await accept.employeeCompensation.findMany({ where: { userId: 'usr_fail' } });
      expect(rows).toHaveLength(1);
      expect(rows[0].effectiveTo).toBeNull();
      expect(rows[0].basicAmountCents).toBe(1000);
    } finally {
      await accept.$executeRawUnsafe('DROP TRIGGER IF EXISTS phase2d_fail_successor ON "EmployeeCompensation"');
      await accept.$executeRawUnsafe('DROP FUNCTION IF EXISTS phase2d_fail_successor()');
    }
  });
});

async function seedCalculatedRun(
  prisma: PrismaClient,
  key: string,
  frequency: PayFrequency,
  basic: number,
  periodEnd: Date,
  captured: {
    capturedHourlyRateCents?: number;
    capturedDailyRateCents?: number;
    capturedWorkedMinutes?: number;
    capturedPayableDays?: number;
  },
) {
  const userId = `usr_${key}`;
  await prisma.user.create({
    data: {
      id: userId,
      schoolId: 'sch_pay',
      role: UserRole.staff,
      username: key,
      email: `${key}@phase2d.local`,
      firstName: key,
      lastName: 'Emp',
      passwordHash: 'x',
    },
  });
  const from = day('2026-01-01');
  const compensation = await prisma.employeeCompensation.create({
    data: {
      schoolId: 'sch_pay',
      userId,
      payFrequency: frequency,
      basicAmountCents: basic,
      hourlyRateCents: frequency === PayFrequency.HOURLY ? 6000 : null,
      dailyRateCents: frequency === PayFrequency.DAILY ? 20000 : null,
      effectiveFrom: from,
      reason: key,
    },
  });
  const allocation = await prisma.employeeBranchAllocation.create({
    data: {
      schoolId: 'sch_pay',
      userId,
      effectiveFrom: from,
      lines: { create: { schoolId: 'sch_pay', branchId: 'br_pay', weightBp: 10000 } },
    },
  });
  const period = await prisma.payrollPeriod.create({
    data: {
      schoolId: 'sch_pay',
      label: key,
      startDate: day('2026-03-01'),
      endDate: periodEnd,
      payDate: day('2026-03-28'),
    },
  });
  const run = await prisma.payrollRun.create({
    data: { schoolId: 'sch_pay', periodId: period.id, status: PayrollRunStatus.CALCULATED },
  });
  await prisma.payrollEmployeeSnapshot.create({
    data: {
      schoolId: 'sch_pay',
      runId: run.id,
      payPeriodId: period.id,
      userId,
      compensationId: compensation.id,
      compensationEffectiveFrom: from,
      sourceAllocationId: allocation.id,
      sourceAllocationEffectiveFrom: from,
      employeeCode: key,
      employeeName: key,
      payFrequency: frequency,
      basicCents: basic,
      capturedBasicAmountCents: basic,
      capturedHourlyRateCents: captured.capturedHourlyRateCents ?? null,
      capturedDailyRateCents: captured.capturedDailyRateCents ?? null,
      capturedWorkedMinutes: captured.capturedWorkedMinutes ?? null,
      capturedPayableDays: captured.capturedPayableDays ?? null,
      grossCents: basic,
      deductionCents: 0,
      netCents: basic,
      employerCostCents: 0,
      costAllocations: {
        create: { schoolId: 'sch_pay', branchId: 'br_pay', weightBp: 10000, employerCents: 0 },
      },
    },
  });
  return run.id;
}

describe('phase 2d fee and chapa transactions', () => {
  const accept = clientFor(acceptUrl);
  const other = clientFor(acceptUrl);

  afterAll(async () => {
    await accept.$disconnect();
    await other.$disconnect();
  });

  async function financeBase() {
    await assertCluster(accept, 'chora_phase2d_accept');
    const cleanup = [
      'DROP TRIGGER IF EXISTS phase2d_fail_installment ON "FeeInstallment"',
      'DROP TRIGGER IF EXISTS phase2d_pause_new_fee ON "StudentFee"',
      'DROP TRIGGER IF EXISTS phase2d_fail_complete ON "Payment"',
      'DROP TABLE IF EXISTS phase2d_flags',
      `DELETE FROM "Payment" WHERE "schoolId" = 'sch_fee'`,
      `DELETE FROM "FeeInstallment" WHERE "studentFeeId" IN (SELECT id FROM "StudentFee" WHERE "schoolId" = 'sch_fee')`,
      `DELETE FROM "StudentFee" WHERE "schoolId" = 'sch_fee'`,
    ];
    for (const statement of cleanup) {
      await accept.$executeRawUnsafe(statement);
    }
    const existing = await accept.school.findUnique({ where: { id: 'sch_fee' } });
    if (existing) {
      const profile = await accept.studentProfile.findUnique({ where: { id: 'sp_fee' } });
      if (!profile) {
        await accept.studentProfile.create({
          data: { id: 'sp_fee', userId: 'usr_stu', schoolId: 'sch_fee', gradeId: 'gr_fee' },
        });
      }
      return;
    }
    await accept.$transaction(async (tx) => {
      await tx.school.create({
        data: { id: 'sch_fee', name: 'Fees', slug: 'fee-school', joinCode: 'join-fee' },
      });
      await tx.branch.create({
        data: { id: 'br_fee', schoolId: 'sch_fee', name: 'Main', code: 'MAIN', isDefault: true },
      });
      await tx.user.create({
        data: {
          id: 'usr_stu',
          schoolId: 'sch_fee',
          role: UserRole.student,
          username: 'stu',
          email: 'stu@phase2d.local',
          firstName: 'Stu',
          lastName: 'Dent',
          passwordHash: 'x',
        },
      });
      await tx.grade.create({
        data: { id: 'gr_fee', schoolId: 'sch_fee', name: 'Grade 1', sortOrder: 1 },
      });
      await tx.studentProfile.create({
        data: { id: 'sp_fee', userId: 'usr_stu', schoolId: 'sch_fee', gradeId: 'gr_fee' },
      });
      await tx.academicYear.create({
        data: {
          id: 'ay_fee',
          schoolId: 'sch_fee',
          name: '2026',
          startDate: day('2026-01-01'),
          endDate: day('2026-12-31'),
        },
      });
      await tx.feeType.create({
        data: { id: 'ft_fee', schoolId: 'sch_fee', name: 'Tuition', code: 'TUITION' },
      });
    });
  }

  function financeService(prisma: PrismaClient, verify: (txRef: string) => Promise<unknown>) {
    return new FinanceService(
      prisma as never,
      { assertActive: async () => undefined } as never,
      { verifyTransaction: verify } as never,
    );
  }

  async function createFee(installmentCount: number, amountCents: number, label: string) {
    const service = financeService(accept, async () => {
      throw new Error('provider was not called');
    });
    return (service as unknown as {
      createStudentFeeFromSchedule: (...args: unknown[]) => Promise<{ id: string }>;
    }).createStudentFeeFromSchedule(
      'sch_fee',
      'sp_fee',
      {
        id: `sched-${label}`,
        feeTypeId: 'ft_fee',
        academicYearId: 'ay_fee',
        amountCents,
        installmentCount,
        feeType: { name: label },
      },
      day('2026-02-01'),
    );
  }

  it('commits a fee with its installments and rolls the fee back when an installment fails', async () => {
    await financeBase();
    await accept.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS phase2d_flags (name text PRIMARY KEY)
    `);
    await accept.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION phase2d_fail_installment() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF EXISTS (SELECT 1 FROM phase2d_flags WHERE name = 'fail_installment') THEN
          RAISE EXCEPTION 'phase2d installment failure';
        END IF;
        RETURN NEW;
      END $$
    `);
    await accept.$executeRawUnsafe(`
      CREATE TRIGGER phase2d_fail_installment
      BEFORE INSERT ON "FeeInstallment"
      FOR EACH ROW EXECUTE FUNCTION phase2d_fail_installment()
    `);
    try {
      await accept.$executeRaw`INSERT INTO phase2d_flags (name) VALUES ('fail_installment')`;
      await expect(createFee(3, 10000, 'rollback-fee')).rejects.toThrow(/installment failure/);
      expect(await accept.studentFee.count({ where: { label: 'rollback-fee' } })).toBe(0);
      await accept.$executeRaw`DELETE FROM phase2d_flags WHERE name = 'fail_installment'`;
      const fee = await createFee(3, 10000, 'committed-fee');
      const installments = await accept.feeInstallment.findMany({
        where: { studentFeeId: fee.id },
        orderBy: { number: 'asc' },
      });
      expect(installments.map((row) => row.amountCents)).toEqual([3333, 3333, 3334]);
    } finally {
      await accept.$executeRawUnsafe('DROP TRIGGER IF EXISTS phase2d_fail_installment ON "FeeInstallment"');
      await accept.$executeRawUnsafe('DROP FUNCTION IF EXISTS phase2d_fail_installment()');
    }
  });

  it('hides an uncommitted fee from another connection and then rejects a fee-level hold', async () => {
    await financeBase();
    await assertCluster(other, 'chora_phase2d_accept');
    await accept.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION phase2d_pause_new_fee() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.label = 'race-fee' THEN
          PERFORM pg_advisory_lock(0, 8421001);
          PERFORM pg_advisory_unlock(0, 8421001);
        END IF;
        RETURN NEW;
      END $$
    `);
    await accept.$executeRawUnsafe(`
      CREATE TRIGGER phase2d_pause_new_fee
      AFTER INSERT ON "StudentFee"
      FOR EACH ROW EXECUTE FUNCTION phase2d_pause_new_fee()
    `);
    let release: (value?: void) => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked: (value?: void) => void = () => undefined;
    const lockHeld = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const locker = other.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_lock(0, 8421001)`;
        locked();
        await released;
        await tx.$executeRaw`SELECT pg_advisory_unlock(0, 8421001)`;
      },
      { timeout: 20000, maxWait: 5000 },
    );
    try {
      await lockHeld;
      const creating = createFee(3, 9000, 'race-fee');
      const started = Date.now();
      let waiting = 0;
      while (waiting === 0 && Date.now() - started < 8000) {
        const rows = await accept.$queryRaw<Array<{ waiting: number }>>`
          SELECT COUNT(*)::int AS waiting
          FROM pg_locks
          WHERE locktype = 'advisory' AND classid = 0 AND objid = 8421001 AND NOT granted
        `;
        waiting = rows[0].waiting;
        if (!waiting) await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(waiting).toBeGreaterThan(0);
      expect(await other.studentFee.count({ where: { label: 'race-fee' } })).toBe(0);
      release();
      const fee = await creating;
      await locker;
      const installments = await accept.feeInstallment.count({ where: { studentFeeId: fee.id } });
      expect(installments).toBe(3);
      await expect(
        accept.$transaction(async (tx) => {
          await tx.payment.create({
            data: {
              id: 'pay_level',
              schoolId: 'sch_fee',
              studentProfileId: 'sp_fee',
              receiptNumber: 'fee-level-hold',
              amountCents: 1000,
              method: PaymentMethod.CASH,
              status: PaymentStatus.PENDING,
            },
          });
          await tx.paymentFeeHold.create({
            data: {
              paymentId: 'pay_level',
              schoolId: 'sch_fee',
              studentProfileId: 'sp_fee',
              studentFeeId: fee.id,
              amountCents: 1000,
            },
          });
        }),
      ).rejects.toThrow(/installment hold/);
    } finally {
      release();
      await locker.catch(() => undefined);
      await accept.$executeRawUnsafe('DROP TRIGGER IF EXISTS phase2d_pause_new_fee ON "StudentFee"');
      await accept.$executeRawUnsafe('DROP FUNCTION IF EXISTS phase2d_pause_new_fee()');
      await accept.$executeRaw`SELECT pg_advisory_unlock(0, 8421001)`.catch(() => undefined);
    }
  });

  it('rejects installments after a fee-level hold or completed fee-level allocation', async () => {
    await financeBase();
    const plain = await createFee(1, 8000, 'plain-hold');
    await accept.$transaction(async (tx) => {
      await tx.payment.create({
        data: {
          id: 'pay_plain_hold',
          schoolId: 'sch_fee',
          studentProfileId: 'sp_fee',
          receiptNumber: 'plain-hold',
          amountCents: 1500,
          method: PaymentMethod.CASH,
          status: PaymentStatus.PENDING,
        },
      });
      await tx.paymentFeeHold.create({
        data: {
          paymentId: 'pay_plain_hold',
          schoolId: 'sch_fee',
          studentProfileId: 'sp_fee',
          studentFeeId: plain.id,
          amountCents: 1500,
        },
      });
    });
    await expect(
      accept.feeInstallment.create({
        data: { studentFeeId: plain.id, number: 1, amountCents: 8000, dueDate: day('2026-02-01') },
      }),
    ).rejects.toThrow(/fee-level hold/);

    const allocated = await createFee(1, 8000, 'plain-allocation');
    await accept.$transaction(async (tx) => {
      await tx.payment.create({
        data: {
          id: 'pay_plain_alloc',
          schoolId: 'sch_fee',
          studentProfileId: 'sp_fee',
          receiptNumber: 'plain-allocation',
          amountCents: 8000,
          method: PaymentMethod.CASH,
          status: PaymentStatus.COMPLETED,
        },
      });
      await tx.paymentAllocation.create({
        data: { paymentId: 'pay_plain_alloc', studentFeeId: allocated.id, amountCents: 8000 },
      });
      await tx.studentFee.update({
        where: { id: allocated.id },
        data: { paidAmountCents: 8000 },
      });
    });
    await expect(
      accept.feeInstallment.create({
        data: {
          studentFeeId: allocated.id,
          number: 1,
          amountCents: 8000,
          dueDate: day('2026-02-01'),
        },
      }),
    ).rejects.toThrow(/fee-level allocation/);
  });

  it('keeps an installment-level reservation and completes one Chapa callback', async () => {
    await financeBase();
    const fee = await createFee(2, 10000, 'installment-fee');
    const installments = await accept.feeInstallment.findMany({
      where: { studentFeeId: fee.id },
      orderBy: { number: 'asc' },
    });
    await accept.$transaction(async (tx) => {
      await tx.payment.create({
        data: {
          id: 'pay_inst',
          schoolId: 'sch_fee',
          studentProfileId: 'sp_fee',
          receiptNumber: 'inst-hold',
          amountCents: 2000,
          method: PaymentMethod.CASH,
          status: PaymentStatus.PENDING,
        },
      });
      await tx.paymentFeeHold.create({
        data: {
          paymentId: 'pay_inst',
          schoolId: 'sch_fee',
          studentProfileId: 'sp_fee',
          studentFeeId: fee.id,
          installmentId: installments[0].id,
          amountCents: 2000,
        },
      });
    });
    const hold = await accept.paymentFeeHold.findFirst({ where: { paymentId: 'pay_inst' } });
    expect(hold?.installmentId).toBe(installments[0].id);

    const chapaFee = await createFee(1, 100000, 'chapa-fee');
    const txRef = 'C1-chapa-1';
    await pendingChapa(accept, 'pay_chapa', 'rcpt-chapa-1', txRef, chapaFee.id, 25000);
    const verify = verified(txRef, 'prov-1');
    const service = financeService(accept, verify);
    const otherService = financeService(other, verify);
    const results = await Promise.allSettled([
      service.completeChapaPayment(txRef),
      otherService.completeChapaPayment(txRef),
    ]);
    expect(results.filter((row) => row.status === 'fulfilled')).toHaveLength(2);
    await expectPayment(accept, 'pay_chapa', PaymentStatus.COMPLETED, 25000);
    const again = await service.completeChapaPayment(txRef);
    expect(again.reference).toBe(`${txRef}|prov-1`);
    await expectPayment(accept, 'pay_chapa', PaymentStatus.COMPLETED, 25000);

    const mismatch = financeService(accept, verified(txRef, 'prov-other'));
    await expect(mismatch.completeChapaPayment(txRef)).rejects.toThrow(/does not belong/);
    await expectPayment(accept, 'pay_chapa', PaymentStatus.COMPLETED, 25000);
  });

  it('rejects a reused provider reference, a late callback, and a failed approval', async () => {
    await financeBase();
    const fee = await createFee(1, 100000, 'chapa-fee-2');
    await pendingChapa(accept, 'pay_reuse_a', 'rcpt-reuse-a', 'C1-reuse-a', fee.id, 10000);
    await pendingChapa(accept, 'pay_reuse_b', 'rcpt-reuse-b', 'C1-reuse-b', fee.id, 10000);
    const first = financeService(accept, verified('C1-reuse-a', 'prov-shared'));
    await first.completeChapaPayment('C1-reuse-a');
    const second = financeService(accept, verified('C1-reuse-b', 'prov-shared'));
    await expect(second.completeChapaPayment('C1-reuse-b')).rejects.toThrow(/already used/);
    await expectPayment(accept, 'pay_reuse_b', PaymentStatus.PENDING, 0);

    await failedPayment(accept, 'pay_failed', 'rcpt-failed', 'C1-failed', fee.id, 'Rejected');
    await failedPayment(accept, 'pay_cancelled', 'rcpt-cancelled', 'C1-cancelled', fee.id, 'Cancelled');
    const late = financeService(accept, verified('C1-failed', 'prov-late'));
    await expect(late.completeChapaPayment('C1-failed')).rejects.toThrow(/no longer pending/);
    const lateCancel = financeService(accept, verified('C1-cancelled', 'prov-late-2'));
    await expect(lateCancel.completeChapaPayment('C1-cancelled')).rejects.toThrow(/no longer pending/);
    expect((await accept.payment.findUnique({ where: { id: 'pay_failed' } }))?.status).toBe(
      PaymentStatus.FAILED,
    );
    expect((await accept.payment.findUnique({ where: { id: 'pay_cancelled' } }))?.status).toBe(
      PaymentStatus.FAILED,
    );

    await accept.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION phase2d_fail_complete() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.id = 'pay_force' AND NEW.status = 'COMPLETED' THEN
          RAISE EXCEPTION 'phase2d forced approval failure';
        END IF;
        RETURN NEW;
      END $$
    `);
    await accept.$executeRawUnsafe(`
      CREATE TRIGGER phase2d_fail_complete
      BEFORE UPDATE ON "Payment"
      FOR EACH ROW EXECUTE FUNCTION phase2d_fail_complete()
    `);
    try {
      await pendingChapa(accept, 'pay_force', 'rcpt-force', 'C1-force', fee.id, 4000);
      const forced = financeService(accept, verified('C1-force', 'prov-force'));
      await expect(forced.completeChapaPayment('C1-force')).rejects.toThrow(/forced approval failure/);
      await expectPayment(accept, 'pay_force', PaymentStatus.PENDING, 0);
      expect(await accept.paymentAllocation.count({ where: { paymentId: 'pay_force' } })).toBe(0);
    } finally {
      await accept.$executeRawUnsafe('DROP TRIGGER IF EXISTS phase2d_fail_complete ON "Payment"');
      await accept.$executeRawUnsafe('DROP FUNCTION IF EXISTS phase2d_fail_complete()');
    }
  });

  it('keeps one result when completion races rejection or a different provider transaction', async () => {
    await financeBase();
    const fee = await createFee(1, 100000, 'chapa-fee-3');
    await pendingChapa(accept, 'pay_race_reject', 'rcpt-race-reject', 'C1-race-reject', fee.id, 3000);
    const completing = financeService(accept, verified('C1-race-reject', 'prov-race'));
    const rejecting = new FinanceService(
      other as never,
      { assertActive: async () => undefined } as never,
      { verifyTransaction: async () => { throw new Error('not used'); } } as never,
    );
    await Promise.allSettled([
      completing.completeChapaPayment('C1-race-reject'),
      rejecting.rejectPendingPayment('sch_fee', 'pay_race_reject', 'usr_stu', 'Rejected'),
    ]);
    const rejectedRace = await accept.payment.findUnique({
      where: { id: 'pay_race_reject' },
      include: { holds: true, allocations: true },
    });
    expect([PaymentStatus.COMPLETED, PaymentStatus.FAILED]).toContain(rejectedRace?.status);
    expect(rejectedRace?.holds.length === 0).toBe(true);
    if (rejectedRace?.status === PaymentStatus.COMPLETED) {
      expect(rejectedRace.allocations).toHaveLength(1);
    } else {
      expect(rejectedRace?.allocations).toHaveLength(0);
    }

    await pendingChapa(accept, 'pay_race_cancel', 'rcpt-race-cancel', 'C1-race-cancel', fee.id, 3000);
    const cancelling = new FinanceService(
      other as never,
      { assertActive: async () => undefined } as never,
      { verifyTransaction: async () => { throw new Error('not used'); } } as never,
    );
    await Promise.allSettled([
      financeService(accept, verified('C1-race-cancel', 'prov-cancel')).completeChapaPayment('C1-race-cancel'),
      cancelling.rejectPendingPayment('sch_fee', 'pay_race_cancel', 'usr_stu', 'Cancelled'),
    ]);
    const cancelledRace = await accept.payment.findUnique({
      where: { id: 'pay_race_cancel' },
      include: { holds: true, allocations: true },
    });
    expect(cancelledRace?.holds).toHaveLength(0);
    expect(cancelledRace?.status === PaymentStatus.PENDING).toBe(false);

    let calls = 0;
    await pendingChapa(accept, 'pay_two_prov', 'rcpt-two-prov', 'C1-two-prov', fee.id, 5000);
    const racing = () =>
      financeService(accept, async () => {
        calls += 1;
        return {
          status: 'success',
          amount: '50.00',
          currency: 'ETB',
          tx_ref: 'C1-two-prov',
          reference: calls === 1 ? 'prov-a' : 'prov-b',
        };
      });
    const raced = await Promise.allSettled([
      racing().completeChapaPayment('C1-two-prov'),
      racing().completeChapaPayment('C1-two-prov'),
    ]);
    expect(raced.filter((row) => row.status === 'fulfilled')).toHaveLength(1);
    expect(raced.filter((row) => row.status === 'rejected')).toHaveLength(1);
    await expectPayment(accept, 'pay_two_prov', PaymentStatus.COMPLETED, 5000);
    const stored = await accept.payment.findUnique({ where: { id: 'pay_two_prov' } });
    expect(['C1-two-prov|prov-a', 'C1-two-prov|prov-b']).toContain(stored?.reference);
  });
});

function verified(txRef: string, providerReference: string) {
  return async () => ({
    status: 'success',
    amount: txRef === 'C1-two-prov' ? '50.00' : providerReference.startsWith('prov-force') ? '40.00' : amountFor(txRef),
    currency: 'ETB',
    tx_ref: txRef,
    reference: providerReference,
  });
}

function amountFor(txRef: string): string {
  if (txRef === 'C1-chapa-1') return '250.00';
  if (txRef === 'C1-reuse-a' || txRef === 'C1-reuse-b') return '100.00';
  if (txRef === 'C1-race-reject' || txRef === 'C1-race-cancel') return '30.00';
  if (txRef === 'C1-force') return '40.00';
  return '50.00';
}

async function pendingChapa(
  prisma: PrismaClient,
  id: string,
  receipt: string,
  txRef: string,
  studentFeeId: string,
  amountCents: number,
) {
  await prisma.$transaction(async (tx) => {
    await tx.payment.create({
      data: {
        id,
        schoolId: 'sch_fee',
        studentProfileId: 'sp_fee',
        receiptNumber: receipt,
        amountCents,
        method: PaymentMethod.CHAPA,
        status: PaymentStatus.PENDING,
        reference: txRef,
        submittedBy: 'usr_stu',
      },
    });
    await tx.paymentFeeHold.create({
      data: {
        paymentId: id,
        schoolId: 'sch_fee',
        studentProfileId: 'sp_fee',
        studentFeeId,
        amountCents,
      },
    });
  });
}

async function failedPayment(
  prisma: PrismaClient,
  id: string,
  receipt: string,
  txRef: string,
  _studentFeeId: string,
  notes: string,
) {
  await prisma.payment.create({
    data: {
      id,
      schoolId: 'sch_fee',
      studentProfileId: 'sp_fee',
      receiptNumber: receipt,
      amountCents: 1000,
      method: PaymentMethod.CHAPA,
      status: PaymentStatus.FAILED,
      reference: txRef,
      notes,
    },
  });
}

async function expectPayment(
  prisma: PrismaClient,
  id: string,
  status: PaymentStatus,
  paidCents: number,
) {
  const payment = await prisma.payment.findUnique({
    where: { id },
    include: { holds: true, allocations: true },
  });
  expect(payment?.status).toBe(status);
  if (status === PaymentStatus.COMPLETED) {
    expect(payment?.holds).toHaveLength(0);
    expect(payment?.allocations).toHaveLength(1);
    expect(payment?.allocations[0].amountCents).toBe(payment?.amountCents);
  }
  if (status === PaymentStatus.PENDING) {
    expect(payment?.allocations).toHaveLength(0);
    expect(payment?.holds).toHaveLength(1);
    expect(payment?.holds[0].amountCents).toBe(payment?.amountCents);
  }
  const feeId = payment?.allocations[0]?.studentFeeId ?? payment?.holds[0]?.studentFeeId;
  if (feeId && paidCents === 0) {
    const fee = await prisma.studentFee.findUnique({ where: { id: feeId } });
    const allocations = await prisma.paymentAllocation.aggregate({
      where: { studentFeeId: feeId, payment: { status: PaymentStatus.COMPLETED } },
      _sum: { amountCents: true },
    });
    expect(fee?.paidAmountCents).toBe(allocations._sum.amountCents ?? 0);
  }
  if (paidCents > 0 && payment?.allocations[0]) {
    const fee = await prisma.studentFee.findUnique({
      where: { id: payment.allocations[0].studentFeeId! },
    });
    expect(fee?.paidAmountCents).toBeGreaterThanOrEqual(paidCents);
  }
}
