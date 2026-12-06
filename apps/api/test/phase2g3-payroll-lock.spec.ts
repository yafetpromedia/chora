import { PayrollAdjustmentType, PayFrequency, PayrollRunStatus, PrismaClient, UserRole } from '@prisma/client';
import { PayrollService } from '../src/payroll/payroll.service';

/**
 * Real PostgreSQL row-lock coverage for payroll calculation and adjustments.
 * Requires PHASE2G3_URL for disposable database chora_phase2g3_lock on 127.0.0.1:5436.
 * Two Prisma clients are separate connections. Barriers are row and advisory locks.
 */

const databaseUrl = disposableUrl();
const schoolId = 'sch_g3';
const userId = 'usr_g3';
const basicCents = 100_000;
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

function disposableUrl(): string {
  const value = process.env.PHASE2G3_URL;
  if (!value) throw new Error('PHASE2G3_URL is required');
  const parsed = new URL(value);
  if (parsed.hostname !== '127.0.0.1' || parsed.port !== '5436') {
    throw new Error('PHASE2G3_URL must be 127.0.0.1:5436');
  }
  if (parsed.pathname !== '/chora_phase2g3_lock') {
    throw new Error('PHASE2G3_URL must use database chora_phase2g3_lock');
  }
  if (value.toLowerCase().includes('edu_os') || value.includes(':8000')) {
    throw new Error('PHASE2G3_URL points at an application database');
  }
  return value;
}

function client(name: string) {
  const url = new URL(databaseUrl);
  url.searchParams.set('schema', 'public');
  url.searchParams.set('application_name', name);
  url.searchParams.set('connection_limit', '1');
  return new PrismaClient({ datasources: { db: { url: url.toString() } } });
}

type Backend = {
  pid: number;
  application_name: string;
  state: string;
  wait_event_type: string | null;
  wait_event: string | null;
  query: string;
  blocking: number[];
};

type LockRow = {
  pid: number;
  locktype: string;
  mode: string;
  granted: boolean;
  rel: string;
};

type Activity = { backends: Backend[]; locks: LockRow[] };

function asNumber(value: unknown): number {
  return Number(value);
}

function asPidList(value: unknown): number[] {
  if (Array.isArray(value)) return value.map((item) => Number(item));
  const text = String(value ?? '').replace(/[{}]/g, '');
  return text ? text.split(',').map((item) => Number(item.trim())) : [];
}

describe('phase 2g3 payroll lock on disposable postgres', () => {
  const watch = client('phase2g3_watch');
  const sideA = client('phase2g3_a');
  const sideB = client('phase2g3_b');
  const sideE = client('phase2g3_e');
  const settingsLock = client('phase2g3_settings_lock');
  const advisoryLock = client('phase2g3_advisory_lock');
  const serviceA = new PayrollService(sideA as never);
  const serviceB = new PayrollService(sideB as never);
  const serviceE = new PayrollService(sideE as never);

  beforeAll(async () => {
    const identity = await watch.$queryRaw<
      Array<{ db: string; port: number; dir: string; isolation: string }>
    >`SELECT current_database() AS db, inet_server_port() AS port, current_setting('data_directory') AS dir, current_setting('transaction_isolation') AS isolation`;
    const row = identity[0];
    if (
      row.db !== 'chora_phase2g3_lock' ||
      Number(row.port) !== 5436 ||
      !String(row.dir).replace(/\\/g, '/').includes('chora-phase2g3-pg')
    ) {
      throw new Error(`refusing connection db=${row.db} port=${row.port} dir=${row.dir}`);
    }
    const schools = await watch.$queryRaw<Array<{ id: string }>>`SELECT id FROM "School"`;
    if (schools.some((row) => row.id !== schoolId)) {
      throw new Error('refusing to write into a database that already has schools');
    }
    if (schools.length > 0) {
      await resetDisposableRows(watch);
    } else {
      const branches = await watch.$queryRaw<Array<{ count: number }>>`SELECT COUNT(*)::int AS count FROM "Branch"`;
      if (Number(branches[0].count) > 0) await resetDisposableRows(watch);
    }
    await installGate(watch);
    await watch.$transaction(async (tx) => {
      await tx.school.create({
        data: { id: schoolId, name: 'Phase 2G3', slug: 'phase-2g3', joinCode: 'join-2g3' },
      });
      await tx.branch.create({
        data: { id: 'br_g3', schoolId, name: 'Main', code: 'MAIN', isDefault: true },
      });
      await tx.roleTemplate.create({
        data: {
          id: 'rt_g3',
          schoolId,
          slug: 'payroll',
          name: 'Payroll',
          portalRole: UserRole.staff,
        },
      });
      await tx.user.create({
        data: {
          id: userId,
          schoolId,
          role: UserRole.staff,
          roleTemplateId: 'rt_g3',
          username: 'emp',
          email: 'emp@phase2g3.local',
          firstName: 'Ada',
          lastName: 'Lovelace',
          passwordHash: 'x',
        },
      });
      await tx.employeeCompensation.create({
        data: {
          schoolId,
          userId,
          payFrequency: PayFrequency.MONTHLY,
          basicAmountCents: basicCents,
          effectiveFrom: day('2026-01-01'),
          reason: 'hire',
        },
      });
      await tx.employeeBranchAllocation.create({
        data: {
          schoolId,
          userId,
          effectiveFrom: day('2026-01-01'),
          lines: { create: { schoolId, branchId: 'br_g3', weightBp: 10000 } },
        },
      });
    });
    const [pidA] = await sideA.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
    const [pidB] = await sideB.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
    const [isoA] = await sideA.$queryRaw<Array<{ isolation: string }>>`SELECT current_setting('transaction_isolation') AS isolation`;
    const [isoB] = await sideB.$queryRaw<Array<{ isolation: string }>>`SELECT current_setting('transaction_isolation') AS isolation`;
    if (asNumber(pidA.pid) === asNumber(pidB.pid)) {
      throw new Error('clients A and B share a backend');
    }
    console.log(
      JSON.stringify({
        isolation: row.isolation,
        connectionA: { pid: asNumber(pidA.pid), isolation: isoA.isolation },
        connectionB: { pid: asNumber(pidB.pid), isolation: isoB.isolation },
      }),
    );
  });

  afterAll(async () => {
    await Promise.all([
      watch.$disconnect(),
      sideA.$disconnect(),
      sideB.$disconnect(),
      sideE.$disconnect(),
      settingsLock.$disconnect(),
      advisoryLock.$disconnect(),
    ]);
  });

  beforeEach(async () => {
    await setMode(watch, 'run');
  });

  it('scenario A includes an adjustment committed before the locked read', async () => {
    await setMode(watch, 'pause');
    const runId = await seedRun(watch, 'A', '2026-03-01', '2026-03-31');
    await serviceB.addAdjustment(schoolId, userId, runId, adjustment(2500, 'initial'));
    const before = await picture(watch, runId);
    const advisory = await holdAdvisory(advisoryLock);
    const settings = await holdSettings(settingsLock);
    const calculated = serviceA.calculate(schoolId, userId, runId);
    let settled = false;
    try {
      const waitingOnSchool = await waitFor(watch, 'calculation waiting before the run lock', 3000, (snap) => {
        const waiter = snap.backends.find(
          (backend) => backend.application_name === 'phase2g3_a' && backend.wait_event_type === 'Lock',
        );
        const holder = snap.backends.find(
          (backend) => backend.application_name === 'phase2g3_settings_lock',
        );
        return Boolean(
          waiter &&
            holder &&
            waiter.blocking.includes(holder.pid) &&
            snap.locks.some(
              (lock) =>
                lock.pid === holder.pid &&
                lock.rel === '"PayrollSettings"' &&
                lock.mode === 'AccessExclusiveLock' &&
                lock.granted,
            ),
        );
      });
      expect(waitingOnSchool.locks.some((lock) => lock.mode === 'ForUpdate' && lock.granted)).toBe(false);
      await serviceB.addAdjustment(schoolId, userId, runId, adjustment(1500, 'before locked read'));
      const committedBeforeLock = await picture(watch, runId);
      expect(committedBeforeLock.adjustments.map((row) => row.amountCents)).toEqual([1500, 2500]);
      expect(committedBeforeLock.snapshots).toHaveLength(0);
      settings.release();
      await settings.finished;
      const holdingRun = await waitFor(watch, 'calculation holding the run lock', 1500, (snap) => {
        const paused = snap.backends.find((backend) => backend.wait_event === 'advisory');
        return Boolean(
          paused &&
            snap.locks.some(
              (lock) =>
                lock.pid === paused.pid &&
                lock.granted &&
                (lock.mode === 'ForUpdate' ||
                  (lock.rel === '"PayrollRun"' && lock.mode === 'RowShareLock')),
            ),
        );
      });
      const duringLock = await picture(watch, runId);
      expect(duringLock.status).toBe(PayrollRunStatus.DRAFT);
      expect(duringLock.snapshots).toHaveLength(0);
      expect(duringLock.adjustments.map((row) => row.amountCents)).toEqual([1500, 2500]);
      console.log(JSON.stringify({ scenario: 'A', before, waitingOnSchool, committedBeforeLock, holdingRun, duringLock }));
      advisory.release();
      await advisory.finished;
      await calculated;
      settled = true;
      const after = await picture(watch, runId);
      console.log(JSON.stringify({ scenario: 'A-after', after }));
      expect(after.status).toBe(PayrollRunStatus.CALCULATED);
      expect(after.snapshots).toHaveLength(1);
      expect(adjustmentAmounts(after)).toEqual([1500, 2500]);
      expect(after.snapshots[0].grossCents).toBe(basicCents + 4000);
      expect(after.adjustments).toHaveLength(2);
    } finally {
      settings.release();
      advisory.release();
      await Promise.allSettled([settings.finished, advisory.finished]);
      if (!settled) await calculated.catch(() => undefined);
    }
  });

  it('scenario B stores an adjustment that waits on the calculation lock', async () => {
    await setMode(watch, 'pause');
    const runId = await seedRun(watch, 'B', '2026-04-01', '2026-04-30');
    await serviceA.addAdjustment(schoolId, userId, runId, adjustment(1000, 'already stored'));
    const before = await picture(watch, runId);
    const advisory = await holdAdvisory(advisoryLock);
    const calculated = serviceA.calculate(schoolId, userId, runId);
    let added: Promise<unknown> | undefined;
    let settled = false;
    try {
      const calculationHoldsLock = await waitFor(watch, 'calculation advisory pause', 1500, (snap) =>
        snap.backends.some((backend) => backend.wait_event === 'advisory'),
      );
      added = serviceB.addAdjustment(schoolId, userId, runId, adjustment(9999, 'after calculation lock'));
      const blocked = await waitFor(watch, 'adjustment waiting on the run row lock', 1500, (snap) => {
        const holder = snap.backends.find((backend) => backend.wait_event === 'advisory');
        const waiter = snap.backends.find(
          (backend) =>
            backend.wait_event_type === 'Lock' &&
            backend.query.includes('FOR UPDATE') &&
            backend.query.includes('schoolId'),
        );
        return Boolean(holder && waiter && waiter.blocking.includes(holder.pid));
      });
      const during = await picture(watch, runId);
      expect(during.adjustments.map((row) => row.amountCents)).toEqual([1000]);
      console.log(JSON.stringify({ scenario: 'B', before, calculationHoldsLock, blocked, during }));
      advisory.release();
      await advisory.finished;
      await calculated;
      await added;
      settled = true;
      const afterFirst = await picture(watch, runId);
      expect(afterFirst.status).toBe(PayrollRunStatus.CALCULATED);
      expect(afterFirst.snapshots).toHaveLength(1);
      expect(adjustmentAmounts(afterFirst)).toEqual([1000]);
      expect(afterFirst.adjustments.map((row) => row.amountCents)).toEqual([1000, 9999]);
      expect(afterFirst.snapshots[0].grossCents).toBe(basicCents + 1000);
      await setMode(watch, 'run');
      await serviceA.calculate(schoolId, userId, runId);
      const afterSecond = await picture(watch, runId);
      console.log(JSON.stringify({ scenario: 'B-after', afterFirst, afterSecond }));
      expect(afterSecond.status).toBe(PayrollRunStatus.CALCULATED);
      expect(afterSecond.snapshots).toHaveLength(1);
      expect(adjustmentAmounts(afterSecond)).toEqual([1000, 9999]);
      expect(afterSecond.snapshots[0].grossCents).toBe(basicCents + 10999);
      expect(afterSecond.adjustments).toHaveLength(2);
    } finally {
      advisory.release();
      await Promise.allSettled([advisory.finished]);
      if (!settled) {
        await calculated.catch(() => undefined);
        await added?.catch(() => undefined);
      }
    }
  });

  it('scenario C rolls a failed calculation back to the previous snapshot', async () => {
    const runId = await seedRun(watch, 'C', '2026-05-01', '2026-05-31');
    await serviceA.addAdjustment(schoolId, userId, runId, adjustment(3000, 'kept'));
    await serviceA.calculate(schoolId, userId, runId);
    const before = await picture(watch, runId);
    expect(before.status).toBe(PayrollRunStatus.CALCULATED);
    expect(before.snapshots).toHaveLength(1);
    await setMode(watch, 'fail');
    await expect(serviceA.calculate(schoolId, userId, runId)).rejects.toThrow(
      /phase2g3 forced calculation failure/,
    );
    const afterFailure = await picture(watch, runId);
    console.log(JSON.stringify({ scenario: 'C', before, afterFailure }));
    expect(afterFailure.status).toBe(PayrollRunStatus.CALCULATED);
    expect(afterFailure.status).not.toBe(PayrollRunStatus.CALCULATING);
    expect(afterFailure.snapshots.map((row) => row.id)).toEqual(before.snapshots.map((row) => row.id));
    expect(afterFailure.snapshots[0].grossCents).toBe(before.snapshots[0].grossCents);
    expect(adjustmentAmounts(afterFailure)).toEqual([3000]);
    await setMode(watch, 'run');
    await serviceA.calculate(schoolId, userId, runId);
    const afterRetry = await picture(watch, runId);
    console.log(JSON.stringify({ scenario: 'C-retry', afterRetry }));
    expect(afterRetry.status).toBe(PayrollRunStatus.CALCULATED);
    expect(afterRetry.snapshots).toHaveLength(1);
    expect(adjustmentAmounts(afterRetry)).toEqual([3000]);
    expect(afterRetry.snapshots[0].grossCents).toBe(basicCents + 3000);
  });

  it('scenario D keeps the existing adjustment state policy', async () => {
    const cases = [
      ['draft', '2026-07-01', '2026-07-31', PayrollRunStatus.DRAFT, true],
      ['calculated', '2026-08-01', '2026-08-31', PayrollRunStatus.CALCULATED, true],
      ['review', '2026-09-01', '2026-09-30', PayrollRunStatus.UNDER_REVIEW, true],
      ['approved', '2026-10-01', '2026-10-31', PayrollRunStatus.APPROVED, false],
      ['paid', '2026-11-01', '2026-11-30', PayrollRunStatus.PAID, false],
      ['closed', '2026-12-01', '2026-12-31', PayrollRunStatus.CLOSED, false],
    ] as const;
    const results = [];
    for (const [label, start, end, status, allowed] of cases) {
      const runId = await seedRun(watch, label, start, end);
      await watch.payrollRun.update({ where: { id: runId }, data: { status } });
      const attempt = serviceB.addAdjustment(schoolId, userId, runId, adjustment(500, label));
      if (allowed) {
        await attempt;
      } else {
        await expect(attempt).rejects.toThrow('Payroll is locked');
      }
      const after = await picture(watch, runId);
      results.push({ label, status: after.status, adjustments: after.adjustments });
      expect(after.status).toBe(status);
      expect(after.adjustments).toEqual(allowed ? [{ amountCents: 500, reason: label }] : []);
    }
    console.log(JSON.stringify({ scenario: 'D', results }));
  });

  it('scenario E serializes two calculations of the same run', async () => {
    await setMode(watch, 'pause');
    const runId = await seedRun(watch, 'E', '2026-06-01', '2026-06-30');
    await serviceA.addAdjustment(schoolId, userId, runId, adjustment(4000, 'shared'));
    const before = await picture(watch, runId);
    const advisory = await holdAdvisory(advisoryLock);
    const first = serviceA.calculate(schoolId, userId, runId);
    let second: Promise<unknown> | undefined;
    let settled = false;
    try {
      await waitFor(watch, 'first calculation holds the run', 1500, (snap) =>
        snap.backends.some((backend) => backend.wait_event === 'advisory'),
      );
      second = serviceE.calculate(schoolId, userId, runId);
      const blocked = await waitFor(watch, 'second calculation waits on the run lock', 1500, (snap) => {
        const holder = snap.backends.find((backend) => backend.wait_event === 'advisory');
        const waiter = snap.backends.find(
          (backend) =>
            backend.application_name === 'phase2g3_e' &&
            backend.wait_event_type === 'Lock' &&
            backend.query.includes('FOR UPDATE'),
        );
        return Boolean(holder && waiter && waiter.blocking.includes(holder.pid));
      });
      console.log(JSON.stringify({ scenario: 'E', before, blocked }));
      advisory.release();
      await advisory.finished;
      await Promise.all([first, second]);
      settled = true;
      const after = await picture(watch, runId);
      const primary = await watch.$queryRaw<Array<{ count: number }>>`
        SELECT COUNT(*)::int AS count
        FROM "PayrollEmployeeSnapshot"
        WHERE "payPeriodId" = (SELECT "periodId" FROM "PayrollRun" WHERE id = ${runId})
          AND "userId" = ${userId}
          AND "paySlot" = 'primary'
      `;
      console.log(JSON.stringify({ scenario: 'E-after', after, primaryCount: Number(primary[0].count) }));
      expect(after.status).toBe(PayrollRunStatus.CALCULATED);
      expect(after.snapshots).toHaveLength(1);
      expect(Number(primary[0].count)).toBe(1);
      expect(adjustmentAmounts(after)).toEqual([4000]);
      expect(after.snapshots[0].grossCents).toBe(basicCents + 4000);
      expect(after.adjustments).toHaveLength(1);
    } finally {
      advisory.release();
      await Promise.allSettled([advisory.finished]);
      if (!settled) {
        await first.catch(() => undefined);
        await second?.catch(() => undefined);
      }
    }
  });
});

function adjustment(amountCents: number, reason: string) {
  return { userId, type: PayrollAdjustmentType.BONUS, amountCents, reason };
}

async function seedRun(prisma: PrismaClient, label: string, start: string, end: string) {
  const period = await prisma.payrollPeriod.create({
    data: {
      schoolId,
      label,
      startDate: day(start),
      endDate: day(end),
      payDate: day(end),
    },
  });
  const run = await prisma.payrollRun.create({
    data: { schoolId, periodId: period.id, status: PayrollRunStatus.DRAFT },
  });
  return run.id;
}

async function setMode(prisma: PrismaClient, mode: 'run' | 'pause' | 'fail') {
  await prisma.$executeRaw`UPDATE phase2g3_gate SET mode = ${mode} WHERE id = 1`;
}

async function picture(prisma: PrismaClient, runId: string) {
  const run = await prisma.payrollRun.findFirst({ where: { id: runId, schoolId } });
  const adjustments = await prisma.payrollAdjustment.findMany({
    where: { runId, schoolId },
    orderBy: { amountCents: 'asc' },
    select: { amountCents: true, reason: true },
  });
  const snapshots = await prisma.payrollEmployeeSnapshot.findMany({
    where: { runId, schoolId },
    include: { lines: true },
    orderBy: { id: 'asc' },
  });
  return {
    status: run?.status ?? null,
    adjustments,
    snapshots: snapshots.map((snapshot) => ({
      id: snapshot.id,
      grossCents: snapshot.grossCents,
      netCents: snapshot.netCents,
      lines: snapshot.lines
        .map((line) => ({ code: line.code, amountCents: line.amountCents }))
        .sort((left, right) => left.code.localeCompare(right.code) || left.amountCents - right.amountCents),
    })),
  };
}

function adjustmentAmounts(state: Awaited<ReturnType<typeof picture>>) {
  return state.snapshots
    .flatMap((snapshot) => snapshot.lines)
    .filter((line) => line.code === 'ADJ_BONUS')
    .map((line) => line.amountCents)
    .sort((left, right) => left - right);
}

async function activity(prisma: PrismaClient): Promise<Activity> {
  const backends = await prisma.$queryRaw<
    Array<{
      pid: number;
      application_name: string;
      state: string;
      wait_event_type: string | null;
      wait_event: string | null;
      query: string;
      blocking: unknown;
    }>
  >`SELECT pid, application_name, state, wait_event_type, wait_event, left(query, 500) AS query, pg_blocking_pids(pid) AS blocking
     FROM pg_stat_activity
     WHERE datname = current_database() AND backend_type = 'client backend'`;
  const locks = await prisma.$queryRaw<
    Array<{ pid: number; locktype: string; mode: string; granted: boolean; rel: string | null }>
  >`SELECT l.pid, l.locktype, l.mode, l.granted,
            CASE WHEN l.locktype = 'relation' THEN l.relation::regclass::text ELSE '' END AS rel
     FROM pg_locks l
     JOIN pg_stat_activity a ON a.pid = l.pid
     WHERE a.datname = current_database()`;
  return {
    backends: backends.map((backend) => ({
      ...backend,
      pid: asNumber(backend.pid),
      blocking: asPidList(backend.blocking),
    })),
    locks: locks.map((lock) => ({
      ...lock,
      pid: asNumber(lock.pid),
      rel: lock.rel ?? '',
      granted: Boolean(lock.granted),
    })),
  };
}

async function waitFor(
  prisma: PrismaClient,
  label: string,
  timeoutMs: number,
  ready: (snap: Activity) => boolean,
) {
  const started = Date.now();
  let snap = await activity(prisma);
  while (!ready(snap)) {
    if (Date.now() - started > timeoutMs) {
      console.log(JSON.stringify({ timeout: label, snap }));
      throw new Error(`timed out waiting for ${label}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
    snap = await activity(prisma);
  }
  return snap;
}

function hold(client: PrismaClient, acquire: (tx: PrismaClient) => Promise<unknown>, unlockSql?: string) {
  let release!: () => void;
  const done = new Promise<void>((resolve) => {
    release = resolve;
  });
  let held!: () => void;
  let failHold!: (error: unknown) => void;
  const holding = new Promise<void>((resolve, reject) => {
    held = resolve;
    failHold = reject;
  });
  const finished = client.$transaction(
    async (tx) => {
      try {
        await acquire(tx as unknown as PrismaClient);
      } catch (error) {
        failHold(error);
        throw error;
      }
      held();
      try {
        await done;
      } finally {
        if (unlockSql) await tx.$executeRawUnsafe(unlockSql);
      }
    },
    { maxWait: 5000, timeout: 20000 },
  );
  finished.catch(() => undefined);
  return holding.then(() => ({ release, finished }));
}

function holdSettings(client: PrismaClient) {
  return hold(client, (tx) =>
    tx.$executeRawUnsafe('LOCK TABLE "PayrollSettings" IN ACCESS EXCLUSIVE MODE'),
  );
}

function holdAdvisory(client: PrismaClient) {
  return hold(
    client,
    (tx) =>
      tx.$executeRawUnsafe(
        'DO $$ BEGIN PERFORM pg_advisory_unlock_all(); PERFORM pg_advisory_lock(262003); END $$;',
      ),
    'DO $$ BEGIN PERFORM pg_advisory_unlock(262003); END $$;',
  );
}

async function resetDisposableRows(prisma: PrismaClient) {
  await prisma.$executeRawUnsafe('SET session_replication_role = replica');
  try {
    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE
        "PayrollLine",
        "PayrollCostAllocation",
        "Payslip",
        "PayrollPayment",
        "PayrollEmployeeSnapshot",
        "PayrollAdjustment",
        "PayrollAuditEvent",
        "OvertimeApproval",
        "PayrollRun",
        "PayrollPeriod",
        "EmployeeBranchAllocationLine",
        "EmployeeBranchAllocation",
        "EmployeeCompensationLine",
        "EmployeeCompensation",
        "PayrollSettings",
        "TaxBracket",
        "ContributionRule",
        "PayrollRuleSet",
        "CompensationComponent",
        "RoleTemplatePermission",
        "User",
        "RoleTemplate",
        "Branch",
        "School"
      CASCADE
    `);
  } finally {
    await prisma.$executeRawUnsafe('SET session_replication_role = DEFAULT');
  }
}

async function installGate(prisma: PrismaClient) {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS phase2g3_gate (
      id integer PRIMARY KEY,
      mode text NOT NULL
    )
  `);
  await prisma.$executeRawUnsafe(`
    INSERT INTO phase2g3_gate (id, mode) VALUES (1, 'run')
    ON CONFLICT (id) DO UPDATE SET mode = 'run'
  `);
  await prisma.$executeRawUnsafe(`
    CREATE OR REPLACE FUNCTION phase2g3_after_run_update()
    RETURNS trigger LANGUAGE plpgsql AS $fn$
    DECLARE mode text;
    BEGIN
      IF NEW.status = 'CALCULATING' AND OLD.status IS DISTINCT FROM 'CALCULATING' THEN
        SELECT g.mode INTO mode FROM phase2g3_gate g WHERE g.id = 1;
        IF mode = 'pause' THEN
          PERFORM pg_advisory_lock(262003);
          PERFORM pg_advisory_unlock(262003);
        END IF;
      END IF;
      RETURN NULL;
    END;
    $fn$
  `);
  await prisma.$executeRawUnsafe(`
    DROP TRIGGER IF EXISTS phase2g3_after_run_update ON "PayrollRun"
  `);
  await prisma.$executeRawUnsafe(`
    CREATE TRIGGER phase2g3_after_run_update
    AFTER UPDATE ON "PayrollRun"
    FOR EACH ROW
    EXECUTE FUNCTION phase2g3_after_run_update()
  `);
  await prisma.$executeRawUnsafe(`
    CREATE OR REPLACE FUNCTION phase2g3_before_snapshot()
    RETURNS trigger LANGUAGE plpgsql AS $fn$
    DECLARE mode text;
    BEGIN
      SELECT g.mode INTO mode FROM phase2g3_gate g WHERE g.id = 1;
      IF mode = 'fail' THEN
        RAISE EXCEPTION 'phase2g3 forced calculation failure';
      END IF;
      RETURN NEW;
    END;
    $fn$
  `);
  await prisma.$executeRawUnsafe(`
    DROP TRIGGER IF EXISTS phase2g3_before_snapshot ON "PayrollEmployeeSnapshot"
  `);
  await prisma.$executeRawUnsafe(`
    CREATE TRIGGER phase2g3_before_snapshot
    BEFORE INSERT ON "PayrollEmployeeSnapshot"
    FOR EACH ROW
    EXECUTE FUNCTION phase2g3_before_snapshot()
  `);
}
