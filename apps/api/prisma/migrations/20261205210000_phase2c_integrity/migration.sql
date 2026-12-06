-- Historical compensation freeze and installment-after-reservation guard.
-- One transaction. Existing snapshot amounts, dates, statuses, and source ids are not rewritten.
BEGIN;

ALTER TABLE "EmployeeCompensation"
  ADD COLUMN "historyLocked" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "historyLockReason" TEXT;

ALTER TABLE "PayrollEmployeeSnapshot"
  ADD COLUMN "capturedBasicAmountCents" INTEGER,
  ADD COLUMN "capturedHourlyRateCents" INTEGER,
  ADD COLUMN "capturedDailyRateCents" INTEGER,
  ADD COLUMN "capturedWorkedMinutes" INTEGER,
  ADD COLUMN "capturedPayableDays" INTEGER;

-- The previous trigger ignores these new columns, so this flag can be set once.
UPDATE "EmployeeCompensation" c
SET "historyLocked" = true,
    "historyLockReason" = 'Protected because an approved, paid, or closed payroll snapshot for this employee has no compensation source id, and this version covers that payroll period end. The snapshot was not linked or rewritten.'
WHERE EXISTS (
  SELECT 1
  FROM "PayrollEmployeeSnapshot" s
  JOIN "PayrollRun" r ON r.id = s."runId"
  JOIN "PayrollPeriod" p ON p.id = r."periodId"
  WHERE s."compensationId" IS NULL
    AND r.status IN ('APPROVED', 'PAID', 'CLOSED')
    AND s."schoolId" = c."schoolId"
    AND s."userId" = c."userId"
    AND c."effectiveFrom" <= p."endDate"
    AND (c."effectiveTo" IS NULL OR c."effectiveTo" > p."endDate")
);

CREATE OR REPLACE FUNCTION guard_compensation_version()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  bound date;
  protected boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."historyLocked" OR snapshot_refs_source(OLD.id, 'compensation') THEN
      RAISE EXCEPTION 'compensation version referenced by payroll cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD."historyLocked" AND NEW."historyLocked" IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'historical compensation protection cannot be removed';
  END IF;

  protected := OLD."historyLocked" OR snapshot_refs_source(OLD.id, 'compensation');
  IF protected THEN
    IF NEW."schoolId" IS DISTINCT FROM OLD."schoolId"
       OR NEW."userId" IS DISTINCT FROM OLD."userId"
       OR NEW."effectiveFrom" IS DISTINCT FROM OLD."effectiveFrom"
       OR NEW."basicAmountCents" IS DISTINCT FROM OLD."basicAmountCents"
       OR NEW."hourlyRateCents" IS DISTINCT FROM OLD."hourlyRateCents"
       OR NEW."dailyRateCents" IS DISTINCT FROM OLD."dailyRateCents"
       OR NEW."payFrequency" IS DISTINCT FROM OLD."payFrequency"
       OR NEW."currency" IS DISTINCT FROM OLD."currency"
       OR NEW."reason" IS DISTINCT FROM OLD."reason"
       OR NEW."approvedById" IS DISTINCT FROM OLD."approvedById"
       OR NEW."historyLocked" IS DISTINCT FROM OLD."historyLocked"
       OR NEW."historyLockReason" IS DISTINCT FROM OLD."historyLockReason"
    THEN
      RAISE EXCEPTION 'protected compensation fields are immutable';
    END IF;
    IF NEW."effectiveTo" IS DISTINCT FROM OLD."effectiveTo" THEN
      bound := max_snapshot_period_end(OLD.id, 'compensation');
      IF NEW."effectiveTo" IS NULL
         OR NEW."effectiveTo" <= NEW."effectiveFrom"
         OR (bound IS NOT NULL AND NEW."effectiveTo" <= bound) THEN
        RAISE EXCEPTION 'effectiveTo cannot move across a payroll period that uses this compensation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION guard_compensation_lines()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  version_id text;
  locked boolean;
BEGIN
  version_id := COALESCE(NEW."compensationId", OLD."compensationId");
  SELECT "historyLocked" INTO locked
  FROM "EmployeeCompensation"
  WHERE id = version_id;
  IF COALESCE(locked, false) OR snapshot_refs_source(version_id, 'compensation') THEN
    RAISE EXCEPTION 'compensation lines used by payroll are immutable';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "EmployeeCompensation"
    WHERE "historyLocked" AND ("historyLockReason" IS NULL OR btrim("historyLockReason") = '')
  ) THEN
    RAISE EXCEPTION 'historical compensation lock is missing its reason';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "PayrollEmployeeSnapshot"
    WHERE "capturedBasicAmountCents" IS NOT NULL
       OR "capturedHourlyRateCents" IS NOT NULL
       OR "capturedDailyRateCents" IS NOT NULL
       OR "capturedWorkedMinutes" IS NOT NULL
       OR "capturedPayableDays" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'historical payroll snapshots were given captured inputs';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION reject_installment_after_fee_level_reservation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "PaymentFeeHold"
    WHERE "studentFeeId" = NEW."studentFeeId"
      AND "installmentId" IS NULL
  ) THEN
    RAISE EXCEPTION 'a fee with a fee-level hold cannot gain installments';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM "PaymentAllocation" a
    JOIN "Payment" p ON p.id = a."paymentId"
    WHERE p.status = 'COMPLETED'
      AND a."studentFeeId" = NEW."studentFeeId"
      AND a."installmentId" IS NULL
  ) THEN
    RAISE EXCEPTION 'a fee with a completed fee-level allocation cannot gain installments';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER fee_installment_rejects_fee_level_reservation
BEFORE INSERT ON "FeeInstallment"
FOR EACH ROW
EXECUTE FUNCTION reject_installment_after_fee_level_reservation();

-- A provider reference may complete only one Chapa payment.
-- Pending references have no "|" and are not included. Existing rows are not rewritten.
DO $$
BEGIN
  IF EXISTS (
    SELECT split_part("reference", '|', 2)
    FROM "Payment"
    WHERE "method" = 'CHAPA'
      AND "reference" LIKE '%|%'
      AND split_part("reference", '|', 2) <> ''
    GROUP BY split_part("reference", '|', 2)
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'chapa provider reference is already used by more than one payment';
  END IF;
END $$;

CREATE UNIQUE INDEX "Payment_chapa_provider_reference_key"
ON "Payment" ((split_part("reference", '|', 2)))
WHERE "method" = 'CHAPA'
  AND "reference" LIKE '%|%'
  AND split_part("reference", '|', 2) <> '';

COMMIT;
