-- A history-locked compensation version must keep covering every unsourced
-- protected payroll period that caused the lock. This does not write a
-- compensation id onto any snapshot and does not change snapshot values.
BEGIN;

CREATE OR REPLACE FUNCTION unsourced_protected_period_end(
  school_id text,
  user_id text,
  version_from date,
  version_to date
)
RETURNS date
LANGUAGE sql
STABLE
AS $$
  SELECT MAX(per."endDate")
  FROM "PayrollEmployeeSnapshot" s
  JOIN "PayrollRun" r ON r.id = s."runId"
  JOIN "PayrollPeriod" per ON per.id = r."periodId"
  WHERE s."compensationId" IS NULL
    AND r.status IN ('APPROVED', 'PAID', 'CLOSED')
    AND s."schoolId" = school_id
    AND s."userId" = user_id
    AND version_from <= per."endDate"
    AND (version_to IS NULL OR version_to > per."endDate");
$$;

CREATE OR REPLACE FUNCTION guard_compensation_version()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  bound date;
  unsourced_bound date;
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
      unsourced_bound := NULL;
      IF OLD."historyLocked" THEN
        unsourced_bound := unsourced_protected_period_end(
          OLD."schoolId",
          OLD."userId",
          OLD."effectiveFrom",
          OLD."effectiveTo"
        );
      END IF;
      IF NEW."effectiveTo" IS NULL OR NEW."effectiveTo" <= NEW."effectiveFrom" THEN
        RAISE EXCEPTION 'effectiveTo cannot move across a payroll period that uses this compensation';
      END IF;
      IF bound IS NOT NULL AND NEW."effectiveTo" <= bound THEN
        RAISE EXCEPTION 'effectiveTo cannot move across a payroll period that uses this compensation';
      END IF;
      IF unsourced_bound IS NOT NULL AND NEW."effectiveTo" <= unsourced_bound THEN
        RAISE EXCEPTION 'effectiveTo cannot uncover a protected payroll period whose compensation source is unknown';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
