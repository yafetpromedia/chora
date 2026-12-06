-- Seed unsourced payroll history before the Phase 2C migration runs.
-- This file does not attach compensation source ids.
BEGIN;

DO $$
BEGIN
  IF current_database() <> 'chora_phase2d_history' OR inet_server_port() <> 5435 THEN
    RAISE EXCEPTION 'refusing to seed a non-disposable database';
  END IF;
  IF position('chora-phase2d-pg' IN current_setting('data_directory')) = 0 THEN
    RAISE EXCEPTION 'refusing to seed a non-disposable data directory';
  END IF;
END $$;

INSERT INTO "School" (id, name, slug, "joinCode", "updatedAt")
VALUES ('sch_h', 'History School', 'history-school', 'join-history', CURRENT_TIMESTAMP);

INSERT INTO "Branch" (id, "schoolId", name, code, "isDefault", "updatedAt")
VALUES ('br_h', 'sch_h', 'History', 'MAIN', true, CURRENT_TIMESTAMP);

INSERT INTO "User" (id, "schoolId", role, username, email, "firstName", "lastName", "passwordHash", "updatedAt")
VALUES
  ('usr_h', 'sch_h', 'staff', 'hist-emp', 'hist-emp@phase2d.local', 'Hist', 'Emp', 'x', CURRENT_TIMESTAMP),
  ('usr_other', 'sch_h', 'staff', 'hist-other', 'hist-other@phase2d.local', 'Other', 'Emp', 'x', CURRENT_TIMESTAMP);

INSERT INTO "EmployeeCompensation" (
  id, "schoolId", "userId", "basicAmountCents", "effectiveFrom", "effectiveTo", reason, "updatedAt"
) VALUES (
  'comp_before', 'sch_h', 'usr_h', 100000, DATE '2025-01-01', DATE '2026-01-01', 'before the period', CURRENT_TIMESTAMP
);

INSERT INTO "EmployeeCompensation" (
  id, "schoolId", "userId", "basicAmountCents", "effectiveFrom", reason, "updatedAt"
) VALUES
  ('comp_cover', 'sch_h', 'usr_h', 111000, DATE '2026-01-01', 'covers the unsourced period', CURRENT_TIMESTAMP),
  ('comp_other', 'sch_h', 'usr_other', 444000, DATE '2026-01-01', 'unrelated employee', CURRENT_TIMESTAMP);

INSERT INTO "PayrollPeriod" (id, "schoolId", label, "startDate", "endDate", "payDate", "updatedAt")
VALUES ('per_h', 'sch_h', 'Jan 2026', DATE '2026-01-01', DATE '2026-01-31', DATE '2026-02-05', CURRENT_TIMESTAMP);

INSERT INTO "PayrollRun" (id, "schoolId", "periodId", status, "updatedAt")
VALUES ('run_h', 'sch_h', 'per_h', 'APPROVED', CURRENT_TIMESTAMP);

INSERT INTO "PayrollEmployeeSnapshot" (
  id, "schoolId", "runId", "payPeriodId", "userId", "employeeCode", "employeeName", "payFrequency",
  "basicCents", "grossCents", "deductionCents", "netCents", "employerCostCents"
) VALUES (
  'snap_h', 'sch_h', 'run_h', 'per_h', 'usr_h', 'H1', 'Hist Emp', 'MONTHLY',
  222000, 333000, 10000, 323000, 0
);

COMMIT;
