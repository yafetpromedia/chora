-- Disposable-database checks for the finance and payroll foundation.
-- Each expected failure is rolled back. The fixture transaction commits only if every check passes.

BEGIN;

INSERT INTO "School" (id, name, slug, "joinCode", "updatedAt")
VALUES ('sch_a', 'School A', 'school-a', 'join-a', CURRENT_TIMESTAMP),
       ('sch_b', 'School B', 'school-b', 'join-b', CURRENT_TIMESTAMP);

INSERT INTO "Branch" (id, "schoolId", name, code, "isDefault", "updatedAt")
VALUES ('br_a', 'sch_a', 'School A', 'MAIN', true, CURRENT_TIMESTAMP),
       ('br_b', 'sch_b', 'School B', 'MAIN', true, CURRENT_TIMESTAMP),
       ('br_a2', 'sch_a', 'North', 'NORTH', false, CURRENT_TIMESTAMP);

INSERT INTO "User" (id, "schoolId", role, username, email, "firstName", "lastName", "passwordHash", "updatedAt")
VALUES
  ('usr_emp', 'sch_a', 'admin', 'emp', 'emp@phase2a.local', 'Emp', 'One', 'x', CURRENT_TIMESTAMP),
  ('usr_stu', 'sch_a', 'student', 'stu', 'stu@phase2a.local', 'Stu', 'One', 'x', CURRENT_TIMESTAMP),
  ('usr_stu_b', 'sch_b', 'student', 'stub', 'stub@phase2a.local', 'Stu', 'Two', 'x', CURRENT_TIMESTAMP);

INSERT INTO "Grade" (id, "schoolId", name, "sortOrder")
VALUES ('gr_a', 'sch_a', 'Grade 1', 1),
       ('gr_b', 'sch_b', 'Grade 1', 1);

INSERT INTO "StudentProfile" (id, "userId", "schoolId", "gradeId")
VALUES ('sp_a', 'usr_stu', 'sch_a', 'gr_a'),
       ('sp_b', 'usr_stu_b', 'sch_b', 'gr_b');

INSERT INTO "AcademicYear" (id, "schoolId", name, "startDate", "endDate")
VALUES ('ay_a', 'sch_a', '2026', DATE '2026-01-01', DATE '2026-12-31'),
       ('ay_b', 'sch_b', '2026', DATE '2026-01-01', DATE '2026-12-31');

INSERT INTO "FeeType" (id, "schoolId", name, code)
VALUES ('ft_a', 'sch_a', 'Tuition', 'TUITION'),
       ('ft_b', 'sch_b', 'Tuition', 'TUITION');

INSERT INTO "StudentFee" (
  id, "schoolId", "studentProfileId", "feeTypeId", "academicYearId",
  label, "totalAmountCents", "amountDueCents", "dueDate", "updatedAt"
) VALUES
  ('fee_plain', 'sch_a', 'sp_a', 'ft_a', 'ay_a', 'Plain', 10000, 10000, DATE '2026-02-01', CURRENT_TIMESTAMP),
  ('fee_inst', 'sch_a', 'sp_a', 'ft_a', 'ay_a', 'Installments', 9000, 9000, DATE '2026-03-01', CURRENT_TIMESTAMP),
  ('fee_b', 'sch_b', 'sp_b', 'ft_b', 'ay_b', 'Other school', 5000, 5000, DATE '2026-02-01', CURRENT_TIMESTAMP);

INSERT INTO "FeeInstallment" (id, "studentFeeId", number, "amountCents", "dueDate")
VALUES ('inst_1', 'fee_inst', 1, 4000, DATE '2026-03-01'),
       ('inst_2', 'fee_inst', 2, 5000, DATE '2026-04-01');

CREATE TEMP TABLE phase2a_ok (name text PRIMARY KEY);

-- Fee with installments cannot take a fee-level hold.
DO $$
BEGIN
  BEGIN
    INSERT INTO "Payment" (id, "schoolId", "studentProfileId", "receiptNumber", "amountCents", method, status)
    VALUES ('pay_bad_level', 'sch_a', 'sp_a', 'r-bad-level', 1000, 'CASH', 'PENDING');
    INSERT INTO "PaymentFeeHold" (id, "paymentId", "schoolId", "studentProfileId", "studentFeeId", "amountCents")
    VALUES ('hold_bad_level', 'pay_bad_level', 'sch_a', 'sp_a', 'fee_inst', 1000);
    RAISE EXCEPTION 'fee-level hold on an installment fee was accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%installment hold%' THEN RAISE; END IF;
  END;
  INSERT INTO phase2a_ok VALUES ('installment fee rejects fee-level hold');
END $$;

-- Fee without installments cannot take an installment hold.
DO $$
BEGIN
  BEGIN
    INSERT INTO "Payment" (id, "schoolId", "studentProfileId", "receiptNumber", "amountCents", method, status)
    VALUES ('pay_bad_plain', 'sch_a', 'sp_a', 'r-bad-plain', 1000, 'CASH', 'PENDING');
    INSERT INTO "PaymentFeeHold" (
      id, "paymentId", "schoolId", "studentProfileId", "studentFeeId", "installmentId", "amountCents"
    ) VALUES ('hold_bad_plain', 'pay_bad_plain', 'sch_a', 'sp_a', 'fee_plain', 'inst_1', 1000);
    RAISE EXCEPTION 'cross-fee installment hold was accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%fee-level hold%' AND SQLERRM NOT LIKE '%foreign key%' AND SQLERRM NOT LIKE '%PaymentFeeHold_installment_fkey%' THEN
      RAISE;
    END IF;
  END;
  INSERT INTO phase2a_ok VALUES ('plain fee rejects installment hold');
END $$;

-- A hold cannot point at another school's fee.
DO $$
BEGIN
  BEGIN
    INSERT INTO "Payment" (id, "schoolId", "studentProfileId", "receiptNumber", "amountCents", method, status)
    VALUES ('pay_cross', 'sch_a', 'sp_a', 'r-cross', 1000, 'CASH', 'PENDING');
    INSERT INTO "PaymentFeeHold" (id, "paymentId", "schoolId", "studentProfileId", "studentFeeId", "amountCents")
    VALUES ('hold_cross', 'pay_cross', 'sch_a', 'sp_a', 'fee_b', 1000);
    RAISE EXCEPTION 'cross-school hold was accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%foreign key%' AND SQLERRM NOT LIKE '%PaymentFeeHold_fee_fkey%' THEN RAISE; END IF;
  END;
  INSERT INTO phase2a_ok VALUES ('cross-school hold rejected');
END $$;

-- Two pending payments cannot reserve more than the unpaid balance.
DO $$
BEGIN
  INSERT INTO "Payment" (id, "schoolId", "studentProfileId", "receiptNumber", "amountCents", method, status)
  VALUES ('pay_hold_1', 'sch_a', 'sp_a', 'r-hold-1', 8000, 'CASH', 'PENDING');
  INSERT INTO "PaymentFeeHold" (id, "paymentId", "schoolId", "studentProfileId", "studentFeeId", "amountCents")
  VALUES ('hold_1', 'pay_hold_1', 'sch_a', 'sp_a', 'fee_plain', 8000);

  BEGIN
    INSERT INTO "Payment" (id, "schoolId", "studentProfileId", "receiptNumber", "amountCents", method, status)
    VALUES ('pay_hold_2', 'sch_a', 'sp_a', 'r-hold-2', 3000, 'CASH', 'PENDING');
    INSERT INTO "PaymentFeeHold" (id, "paymentId", "schoolId", "studentProfileId", "studentFeeId", "amountCents")
    VALUES ('hold_2', 'pay_hold_2', 'sch_a', 'sp_a', 'fee_plain', 3000);
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'competing hold was accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%exceed%' THEN RAISE; END IF;
  END;
  INSERT INTO phase2a_ok VALUES ('competing pending holds rejected');
END $$;

-- A completed cashier payment cannot consume the reserved remainder.
DO $$
BEGIN
  BEGIN
    INSERT INTO "Payment" (id, "schoolId", "studentProfileId", "receiptNumber", "amountCents", method, status)
    VALUES ('pay_cashier', 'sch_a', 'sp_a', 'r-cashier', 3000, 'CASH', 'COMPLETED');
    INSERT INTO "PaymentAllocation" (id, "paymentId", "studentFeeId", "amountCents")
    VALUES ('alloc_cashier', 'pay_cashier', 'fee_plain', 3000);
    UPDATE "StudentFee" SET "paidAmountCents" = 3000 WHERE id = 'fee_plain';
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'cashier payment over a hold was accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%exceed%' THEN RAISE; END IF;
  END;
  INSERT INTO phase2a_ok VALUES ('cashier payment respects an existing hold');
END $$;

-- Duplicate fee-level hold.
DO $$
BEGIN
  BEGIN
    INSERT INTO "PaymentFeeHold" (id, "paymentId", "schoolId", "studentProfileId", "studentFeeId", "amountCents")
    VALUES ('hold_dup', 'pay_hold_1', 'sch_a', 'sp_a', 'fee_plain', 1);
    RAISE EXCEPTION 'duplicate fee-level hold was accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%PaymentFeeHold_fee_level%' AND SQLERRM NOT LIKE '%duplicate%' THEN RAISE; END IF;
  END;
  INSERT INTO phase2a_ok VALUES ('duplicate fee-level hold rejected');
END $$;

-- Rejection releases the reservation.
UPDATE "Payment" SET status = 'FAILED' WHERE id = 'pay_hold_1';
DELETE FROM "PaymentFeeHold" WHERE "paymentId" = 'pay_hold_1';

-- Approval path: a new pending hold converts to an allocation atomically.
INSERT INTO "Payment" (id, "schoolId", "studentProfileId", "receiptNumber", "amountCents", method, status)
VALUES ('pay_approve', 'sch_a', 'sp_a', 'r-approve', 4000, 'CASH', 'PENDING');
INSERT INTO "PaymentFeeHold" (id, "paymentId", "schoolId", "studentProfileId", "studentFeeId", "amountCents")
VALUES ('hold_approve', 'pay_approve', 'sch_a', 'sp_a', 'fee_plain', 4000);

-- A failed approval leaves the pending hold in place.
DO $$
BEGIN
  BEGIN
    UPDATE "Payment" SET status = 'COMPLETED' WHERE id = 'pay_approve';
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'completed payment without allocations was accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%allocations equal%' THEN RAISE; END IF;
  END;
  IF NOT EXISTS (
    SELECT 1 FROM "Payment" WHERE id = 'pay_approve' AND status = 'PENDING'
  ) OR NOT EXISTS (
    SELECT 1 FROM "PaymentFeeHold" WHERE id = 'hold_approve'
  ) THEN
    RAISE EXCEPTION 'failed approval did not preserve the pending hold';
  END IF;
  INSERT INTO phase2a_ok VALUES ('failed approval preserves pending holds');
END $$;

UPDATE "StudentFee" SET "paidAmountCents" = 4000 WHERE id = 'fee_plain';
INSERT INTO "PaymentAllocation" (id, "paymentId", "studentFeeId", "amountCents")
VALUES ('alloc_approve', 'pay_approve', 'fee_plain', 4000);
DELETE FROM "PaymentFeeHold" WHERE id = 'hold_approve';
UPDATE "Payment" SET status = 'COMPLETED' WHERE id = 'pay_approve';

-- Deleting a pending payment removes its holds.
INSERT INTO "Payment" (id, "schoolId", "studentProfileId", "receiptNumber", "amountCents", method, status)
VALUES ('pay_chapa', 'sch_a', 'sp_a', 'r-chapa', 1000, 'CHAPA', 'PENDING');
INSERT INTO "PaymentFeeHold" (id, "paymentId", "schoolId", "studentProfileId", "studentFeeId", "amountCents")
VALUES ('hold_chapa', 'pay_chapa', 'sch_a', 'sp_a', 'fee_plain', 1000);
DELETE FROM "Payment" WHERE id = 'pay_chapa';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "PaymentFeeHold" WHERE id = 'hold_chapa') THEN
    RAISE EXCEPTION 'deleting a payment left its hold behind';
  END IF;
  INSERT INTO phase2a_ok VALUES ('payment delete cascades holds');
END $$;

-- Installment hold, duplicate installment hold, and completed installment allocation.
INSERT INTO "Payment" (id, "schoolId", "studentProfileId", "receiptNumber", "amountCents", method, status)
VALUES ('pay_inst', 'sch_a', 'sp_a', 'r-inst', 2500, 'CASH', 'PENDING');
INSERT INTO "PaymentFeeHold" (
  id, "paymentId", "schoolId", "studentProfileId", "studentFeeId", "installmentId", "amountCents"
) VALUES ('hold_inst', 'pay_inst', 'sch_a', 'sp_a', 'fee_inst', 'inst_1', 2500);
DO $$
BEGIN
  BEGIN
    INSERT INTO "PaymentFeeHold" (
      id, "paymentId", "schoolId", "studentProfileId", "studentFeeId", "installmentId", "amountCents"
    ) VALUES ('hold_inst_dup', 'pay_inst', 'sch_a', 'sp_a', 'fee_inst', 'inst_1', 1);
    RAISE EXCEPTION 'duplicate installment hold was accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%PaymentFeeHold_installment_level%' AND SQLERRM NOT LIKE '%duplicate%' THEN RAISE; END IF;
  END;
  INSERT INTO phase2a_ok VALUES ('duplicate installment hold rejected');
END $$;

UPDATE "FeeInstallment" SET "paidAmountCents" = 2500 WHERE id = 'inst_1';
UPDATE "StudentFee" SET "paidAmountCents" = 2500 WHERE id = 'fee_inst';
INSERT INTO "PaymentAllocation" (id, "paymentId", "studentFeeId", "installmentId", "amountCents")
VALUES ('alloc_inst', 'pay_inst', 'fee_inst', 'inst_1', 2500);
DELETE FROM "PaymentFeeHold" WHERE id = 'hold_inst';
UPDATE "Payment" SET status = 'COMPLETED' WHERE id = 'pay_inst';

-- Branch collections stay separate from unattributed collections.
INSERT INTO "Payment" (
  id, "schoolId", "studentProfileId", "receiptNumber", "amountCents", method, status,
  "branchAttribution", "branchId"
) VALUES (
  'pay_branch', 'sch_a', 'sp_a', 'r-branch', 1000, 'CASH', 'COMPLETED', 'BRANCH', 'br_a2'
);
INSERT INTO "PaymentAllocation" (id, "paymentId", "studentFeeId", "amountCents")
VALUES ('alloc_branch', 'pay_branch', 'fee_plain', 1000);
UPDATE "StudentFee" SET "paidAmountCents" = "paidAmountCents" + 1000 WHERE id = 'fee_plain';

DO $$
DECLARE
  unattributed int;
  branched int;
  reserved int;
BEGIN
  SELECT COALESCE(SUM("amountCents"), 0) INTO unattributed
  FROM "Payment"
  WHERE status = 'COMPLETED' AND "branchAttribution" = 'UNATTRIBUTED' AND "schoolId" = 'sch_a';
  SELECT COALESCE(SUM("amountCents"), 0) INTO branched
  FROM "Payment"
  WHERE status = 'COMPLETED' AND "branchAttribution" = 'BRANCH' AND "branchId" = 'br_a2';
  SELECT COALESCE(SUM("amountCents"), 0) INTO reserved FROM "PaymentFeeHold" WHERE "schoolId" = 'sch_a';
  IF unattributed <> 6500 OR branched <> 1000 OR reserved <> 0 THEN
    RAISE EXCEPTION 'collection split unattributed=% branch=% reserved=%', unattributed, branched, reserved;
  END IF;
  IF EXISTS (
    SELECT 1 FROM "Payment"
    WHERE "branchAttribution" = 'UNATTRIBUTED' AND "branchId" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'unattributed payment has a branch';
  END IF;
  INSERT INTO phase2a_ok VALUES ('branch and unattributed collections reconcile');
END $$;

-- Compensation overlap, protected fields, and atomic successor.
INSERT INTO "EmployeeCompensation" (
  id, "schoolId", "userId", "basicAmountCents", "effectiveFrom", reason, "updatedAt"
) VALUES (
  'comp_1', 'sch_a', 'usr_emp', 500000, DATE '2026-01-01', 'initial', CURRENT_TIMESTAMP
);

DO $$
BEGIN
  BEGIN
    INSERT INTO "EmployeeCompensation" (
      id, "schoolId", "userId", "basicAmountCents", "effectiveFrom", "effectiveTo", reason, "updatedAt"
    ) VALUES (
      'comp_overlap', 'sch_a', 'usr_emp', 1, DATE '2026-02-01', DATE '2026-03-01', 'overlap', CURRENT_TIMESTAMP
    );
    RAISE EXCEPTION 'overlapping compensation was accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%conflicting key%' AND SQLERRM NOT LIKE '%EmployeeCompensation_no_overlap%' THEN RAISE; END IF;
  END;
  INSERT INTO phase2a_ok VALUES ('compensation overlap rejected');
END $$;

INSERT INTO "PayrollPeriod" (id, "schoolId", label, "startDate", "endDate", "payDate", "updatedAt")
VALUES ('per_1', 'sch_a', 'Jan', DATE '2026-01-01', DATE '2026-01-31', DATE '2026-02-05', CURRENT_TIMESTAMP);
INSERT INTO "PayrollRun" (id, "schoolId", "periodId", status, "updatedAt")
VALUES ('run_1', 'sch_a', 'per_1', 'CALCULATED', CURRENT_TIMESTAMP);
INSERT INTO "EmployeeBranchAllocation" (id, "schoolId", "userId", "effectiveFrom")
VALUES ('eba_1', 'sch_a', 'usr_emp', DATE '2026-01-01');
INSERT INTO "EmployeeBranchAllocationLine" (id, "allocationId", "schoolId", "branchId", "weightBp")
VALUES ('ebl_1', 'eba_1', 'sch_a', 'br_a', 10000);
INSERT INTO "PayrollEmployeeSnapshot" (
  id, "schoolId", "runId", "payPeriodId", "userId", "compensationId", "compensationEffectiveFrom",
  "sourceAllocationId", "sourceAllocationEffectiveFrom", "employeeCode", "employeeName", "payFrequency",
  "basicCents", "grossCents", "deductionCents", "netCents", "employerCostCents"
) VALUES (
  'snap_1', 'sch_a', 'run_1', 'per_1', 'usr_emp', 'comp_1', DATE '2026-01-01',
  'eba_1', DATE '2026-01-01', 'E1', 'Emp One', 'MONTHLY',
  500000, 500000, 0, 500000, 500000
);
INSERT INTO "PayrollCostAllocation" (id, "snapshotId", "schoolId", "branchId", "weightBp", "employerCents")
VALUES ('pca_1', 'snap_1', 'sch_a', 'br_a', 10000, 500000);

DO $$
BEGIN
  BEGIN
    UPDATE "EmployeeCompensation" SET "basicAmountCents" = 1 WHERE id = 'comp_1';
    RAISE EXCEPTION 'protected compensation amount was changed';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%immutable%' THEN RAISE; END IF;
  END;
  BEGIN
    DELETE FROM "EmployeeBranchAllocationLine" WHERE id = 'ebl_1';
    RAISE EXCEPTION 'protected allocation line was deleted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%immutable%' THEN RAISE; END IF;
  END;
  INSERT INTO phase2a_ok VALUES ('payroll source versions are immutable');
END $$;

-- Closing the predecessor and inserting a successor commits together.
-- A failed successor rolls the close back.
DO $$
BEGIN
  BEGIN
    UPDATE "EmployeeBranchAllocation" SET "effectiveTo" = DATE '2026-04-01' WHERE id = 'eba_1';
    INSERT INTO "EmployeeBranchAllocation" (id, "schoolId", "userId", "effectiveFrom")
    VALUES ('eba_bad', 'sch_a', 'usr_emp', DATE '2026-04-01');
    INSERT INTO "EmployeeBranchAllocationLine" (id, "allocationId", "schoolId", "branchId", "weightBp")
    VALUES ('ebl_bad', 'eba_bad', 'sch_a', 'br_a', 5000);
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'incomplete successor was accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%10000%' THEN RAISE; END IF;
  END;
  IF EXISTS (SELECT 1 FROM "EmployeeBranchAllocation" WHERE id = 'eba_1' AND "effectiveTo" IS NOT NULL) THEN
    RAISE EXCEPTION 'failed successor closed the predecessor';
  END IF;
  INSERT INTO phase2a_ok VALUES ('failed successor leaves the predecessor open');
END $$;

UPDATE "EmployeeCompensation" SET "effectiveTo" = DATE '2026-04-01' WHERE id = 'comp_1';
INSERT INTO "EmployeeCompensation" (
  id, "schoolId", "userId", "basicAmountCents", "effectiveFrom", reason, "updatedAt"
) VALUES (
  'comp_2', 'sch_a', 'usr_emp', 600000, DATE '2026-04-01', 'successor', CURRENT_TIMESTAMP
);
UPDATE "EmployeeBranchAllocation" SET "effectiveTo" = DATE '2026-04-01' WHERE id = 'eba_1';
INSERT INTO "EmployeeBranchAllocation" (id, "schoolId", "userId", "effectiveFrom")
VALUES ('eba_2', 'sch_a', 'usr_emp', DATE '2026-04-01');
INSERT INTO "EmployeeBranchAllocationLine" (id, "allocationId", "schoolId", "branchId", "weightBp")
VALUES ('ebl_2', 'eba_2', 'sch_a', 'br_a2', 6000),
       ('ebl_3', 'eba_2', 'sch_a', 'br_a', 4000);
INSERT INTO phase2a_ok VALUES ('predecessor close and successor insert commit together');

DO $$
DECLARE
  missing int;
BEGIN
  SELECT COUNT(*) INTO missing
  FROM (
    VALUES
      ('installment fee rejects fee-level hold'),
      ('plain fee rejects installment hold'),
      ('cross-school hold rejected'),
      ('competing pending holds rejected'),
      ('cashier payment respects an existing hold'),
      ('duplicate fee-level hold rejected'),
      ('failed approval preserves pending holds'),
      ('payment delete cascades holds'),
      ('duplicate installment hold rejected'),
      ('branch and unattributed collections reconcile'),
      ('compensation overlap rejected'),
      ('payroll source versions are immutable'),
      ('failed successor leaves the predecessor open'),
      ('predecessor close and successor insert commit together')
  ) AS expected(name)
  WHERE NOT EXISTS (SELECT 1 FROM phase2a_ok WHERE phase2a_ok.name = expected.name);
  IF missing <> 0 THEN
    RAISE EXCEPTION '% phase 2a checks did not record success', missing;
  END IF;
END $$;

COMMIT;
