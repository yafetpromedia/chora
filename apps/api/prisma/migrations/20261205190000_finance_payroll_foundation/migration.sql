-- Finance holds, unattributed payments, and payroll source versions.
-- Preconditions run in the previous migration so a violation is the error Prisma reports.
-- This file is one transaction. PostgreSQL rolls it back if any statement fails.
-- Pending payments are not updated. A closed compensation end moves only after
-- the chain checks and a fresh per-row evidence record for that compensation id.
BEGIN;

SET LOCAL lock_timeout = '5s';
LOCK TABLE "Payment" IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE "PaymentAllocation" IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE "EmployeeCompensation" IN SHARE ROW EXCLUSIVE MODE;

DO $$
DECLARE
  pending_count int;
  pending_ids text;
  pending_alloc_count int;
  pending_alloc_ids text;
BEGIN
  SELECT COUNT(*) INTO pending_alloc_count
  FROM (
    SELECT DISTINCT p.id
    FROM "Payment" p
    JOIN "PaymentAllocation" a ON a."paymentId" = p.id
    WHERE p.status = 'PENDING'
  ) s;

  IF pending_alloc_count > 0 THEN
    SELECT string_agg(id, ', ' ORDER BY id) INTO pending_alloc_ids
    FROM (
      SELECT DISTINCT p.id
      FROM "Payment" p
      JOIN "PaymentAllocation" a ON a."paymentId" = p.id
      WHERE p.status = 'PENDING'
      ORDER BY p.id
      LIMIT 20
    ) s;
    RAISE EXCEPTION
      'pending payment already has allocations; count=%; payment ids: %',
      pending_alloc_count, pending_alloc_ids;
  END IF;

  SELECT COUNT(*) INTO pending_count FROM "Payment" WHERE status = 'PENDING';
  IF pending_count > 0 THEN
    SELECT string_agg(id, ', ' ORDER BY id) INTO pending_ids
    FROM (
      SELECT id FROM "Payment" WHERE status = 'PENDING' ORDER BY id LIMIT 20
    ) s;
    RAISE EXCEPTION
      'pending payments must be approved or rejected in the current application before migration; count=%; payment ids: %',
      pending_count, pending_ids;
  END IF;
END $$;

CREATE EXTENSION btree_gist;

CREATE TYPE "PaymentBranchAttribution" AS ENUM ('UNATTRIBUTED', 'BRANCH');

CREATE TABLE "Branch" (
    "id" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Branch_pkey" PRIMARY KEY ("id")
);

INSERT INTO "Branch" ("id", "schoolId", "name", "code", "isDefault", "updatedAt")
SELECT 'br_' || substr(md5(s.id), 1, 24), s.id, s.name, 'MAIN', true, CURRENT_TIMESTAMP
FROM "School" s;

CREATE UNIQUE INDEX "Branch_id_schoolId_key" ON "Branch"("id", "schoolId");
CREATE UNIQUE INDEX "Branch_schoolId_code_key" ON "Branch"("schoolId", "code");
CREATE INDEX "Branch_schoolId_idx" ON "Branch"("schoolId");
CREATE UNIQUE INDEX "Branch_one_default" ON "Branch"("schoolId") WHERE "isDefault";

ALTER TABLE "Branch"
  ADD CONSTRAINT "Branch_schoolId_fkey"
  FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Payment"
  ADD COLUMN "branchAttribution" "PaymentBranchAttribution" NOT NULL DEFAULT 'UNATTRIBUTED',
  ADD COLUMN "branchId" TEXT;

-- Pending payments are left unchanged. Do not invent holds or allocations.

ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_attribution_branch_chk"
  CHECK (
    ("branchAttribution" = 'UNATTRIBUTED' AND "branchId" IS NULL)
    OR ("branchAttribution" = 'BRANCH' AND "branchId" IS NOT NULL)
  );

CREATE UNIQUE INDEX "Payment_id_schoolId_studentProfileId_key"
  ON "Payment"("id", "schoolId", "studentProfileId");

ALTER TABLE "StudentFee" ADD COLUMN "branchId" TEXT;

CREATE UNIQUE INDEX "StudentFee_id_schoolId_studentProfileId_key"
  ON "StudentFee"("id", "schoolId", "studentProfileId");

CREATE UNIQUE INDEX "FeeInstallment_id_studentFeeId_key"
  ON "FeeInstallment"("id", "studentFeeId");

CREATE UNIQUE INDEX "PayrollRun_id_periodId_key"
  ON "PayrollRun"("id", "periodId");

ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_branch_fkey"
  FOREIGN KEY ("branchId", "schoolId") REFERENCES "Branch"("id", "schoolId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "StudentFee"
  ADD CONSTRAINT "StudentFee_branch_fkey"
  FOREIGN KEY ("branchId", "schoolId") REFERENCES "Branch"("id", "schoolId") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "PaymentFeeHold" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "studentProfileId" TEXT NOT NULL,
    "studentFeeId" TEXT NOT NULL,
    "installmentId" TEXT,
    "amountCents" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaymentFeeHold_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PaymentFeeHold_amount_chk" CHECK ("amountCents" >= 1)
);

CREATE UNIQUE INDEX "PaymentFeeHold_fee_level"
  ON "PaymentFeeHold" ("paymentId", "studentFeeId")
  WHERE "installmentId" IS NULL;

CREATE UNIQUE INDEX "PaymentFeeHold_installment_level"
  ON "PaymentFeeHold" ("paymentId", "installmentId")
  WHERE "installmentId" IS NOT NULL;

CREATE INDEX "PaymentFeeHold_paymentId_idx" ON "PaymentFeeHold"("paymentId");
CREATE INDEX "PaymentFeeHold_studentFeeId_idx" ON "PaymentFeeHold"("studentFeeId");
CREATE INDEX "PaymentFeeHold_installmentId_idx" ON "PaymentFeeHold"("installmentId");

ALTER TABLE "PaymentFeeHold"
  ADD CONSTRAINT "PaymentFeeHold_payment_fkey"
  FOREIGN KEY ("paymentId", "schoolId", "studentProfileId")
  REFERENCES "Payment"("id", "schoolId", "studentProfileId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PaymentFeeHold"
  ADD CONSTRAINT "PaymentFeeHold_fee_fkey"
  FOREIGN KEY ("studentFeeId", "schoolId", "studentProfileId")
  REFERENCES "StudentFee"("id", "schoolId", "studentProfileId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PaymentFeeHold"
  ADD CONSTRAINT "PaymentFeeHold_installment_fkey"
  FOREIGN KEY ("installmentId", "studentFeeId")
  REFERENCES "FeeInstallment"("id", "studentFeeId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Chain shape is necessary and not sufficient. Each closed end is shifted only
-- when chora_compensation_end_evidence has one fresh row for that id, with the
-- original effectiveFrom, effectiveTo, and updatedAt copied at review time.
-- This file does not create that table and does not insert the row. A blanket
-- legacy_inclusive statement is not consulted. The operator statement is in
-- the previous migration's comments. Zero closed ends skip the evidence table.
DO $$
DECLARE
  bad_count int;
  bad_ids text;
  closed_count int;
  evidence_count int;
  distinct_count int;
  shifted int;
BEGIN
  SELECT COUNT(*) INTO bad_count
  FROM "EmployeeCompensation"
  WHERE "effectiveTo" IS NOT NULL AND "effectiveTo" < "effectiveFrom";
  IF bad_count > 0 THEN
    SELECT string_agg(id, ', ' ORDER BY id) INTO bad_ids
    FROM (
      SELECT id FROM "EmployeeCompensation"
      WHERE "effectiveTo" IS NOT NULL AND "effectiveTo" < "effectiveFrom"
      ORDER BY id LIMIT 20
    ) s;
    RAISE EXCEPTION
      'inverted employee compensation range; count=%; compensation ids: %',
      bad_count, bad_ids;
  END IF;

  SELECT COUNT(*) INTO bad_count
  FROM "EmployeeCompensation"
  WHERE "effectiveTo" = DATE '5874897-12-31';
  IF bad_count > 0 THEN
    SELECT string_agg(id, ', ' ORDER BY id) INTO bad_ids
    FROM (
      SELECT id FROM "EmployeeCompensation"
      WHERE "effectiveTo" = DATE '5874897-12-31'
      ORDER BY id LIMIT 20
    ) s;
    RAISE EXCEPTION
      'employee compensation effectiveTo cannot be incremented; count=%; compensation ids: %',
      bad_count, bad_ids;
  END IF;

  WITH chain AS (
    SELECT
      c.id,
      c."effectiveTo",
      lead(c."effectiveFrom") OVER (
        PARTITION BY c."schoolId", c."userId"
        ORDER BY c."effectiveFrom", c.id
      ) AS next_from,
      count(*) FILTER (WHERE c."effectiveTo" IS NULL) OVER (
        PARTITION BY c."schoolId", c."userId"
      ) AS open_count,
      row_number() OVER (
        PARTITION BY c."schoolId", c."userId"
        ORDER BY c."effectiveFrom" DESC, c.id DESC
      ) AS rev_rank
    FROM "EmployeeCompensation" c
  )
  SELECT COUNT(*) INTO bad_count
  FROM chain
  WHERE open_count > 1
     OR ("effectiveTo" IS NULL AND rev_rank <> 1)
     OR (rev_rank = 1 AND "effectiveTo" IS NOT NULL)
     OR (
       "effectiveTo" IS NOT NULL
       AND (next_from IS NULL OR "effectiveTo" + INTERVAL '1 day' <> next_from)
     );
  IF bad_count > 0 THEN
    WITH chain AS (
      SELECT
        c.id,
        c."effectiveTo",
        lead(c."effectiveFrom") OVER (
          PARTITION BY c."schoolId", c."userId"
          ORDER BY c."effectiveFrom", c.id
        ) AS next_from,
        count(*) FILTER (WHERE c."effectiveTo" IS NULL) OVER (
          PARTITION BY c."schoolId", c."userId"
        ) AS open_count,
        row_number() OVER (
          PARTITION BY c."schoolId", c."userId"
          ORDER BY c."effectiveFrom" DESC, c.id DESC
        ) AS rev_rank
      FROM "EmployeeCompensation" c
    )
    SELECT string_agg(id, ', ' ORDER BY id) INTO bad_ids
    FROM (
      SELECT id FROM chain
      WHERE open_count > 1
         OR ("effectiveTo" IS NULL AND rev_rank <> 1)
         OR (rev_rank = 1 AND "effectiveTo" IS NOT NULL)
         OR (
           "effectiveTo" IS NOT NULL
           AND (next_from IS NULL OR "effectiveTo" + INTERVAL '1 day' <> next_from)
         )
      ORDER BY id
      LIMIT 20
    ) s;
    RAISE EXCEPTION
      'compensation chain is not a legacy inclusive abutment; count=%; compensation ids: %',
      bad_count, bad_ids;
  END IF;

  SELECT COUNT(*) INTO closed_count
  FROM "EmployeeCompensation"
  WHERE "effectiveTo" IS NOT NULL;
  IF closed_count > 0 THEN
    IF to_regclass('public.chora_compensation_end_evidence') IS NULL THEN
      RAISE EXCEPTION
        'compensation date conversion is blocked: chora_compensation_end_evidence is missing. Chain shape cannot prove inclusive ends. Insert one fresh evidence row per closed compensation id before migrate deploy';
    END IF;
    EXECUTE 'LOCK TABLE chora_compensation_end_evidence IN SHARE ROW EXCLUSIVE MODE';

    SELECT COUNT(*) INTO bad_count
    FROM (
      SELECT compensation_id
      FROM chora_compensation_end_evidence
      GROUP BY compensation_id
      HAVING COUNT(*) > 1
    ) s;
    IF bad_count > 0 THEN
      SELECT string_agg(compensation_id, ', ' ORDER BY compensation_id) INTO bad_ids
      FROM (
        SELECT compensation_id
        FROM chora_compensation_end_evidence
        GROUP BY compensation_id
        HAVING COUNT(*) > 1
        ORDER BY compensation_id
        LIMIT 20
      ) s;
      RAISE EXCEPTION
        'duplicate compensation end evidence; count=%; compensation ids: %',
        bad_count, bad_ids;
    END IF;

    SELECT COUNT(*) INTO bad_count
    FROM (
      SELECT DISTINCT e.compensation_id
      FROM chora_compensation_end_evidence e
      WHERE NOT EXISTS (
        SELECT 1
        FROM "EmployeeCompensation" c
        WHERE c.id = e.compensation_id
          AND c."effectiveTo" IS NOT NULL
      )
    ) s;
    IF bad_count > 0 THEN
      SELECT string_agg(compensation_id, ', ' ORDER BY compensation_id) INTO bad_ids
      FROM (
        SELECT DISTINCT e.compensation_id
        FROM chora_compensation_end_evidence e
        WHERE NOT EXISTS (
          SELECT 1
          FROM "EmployeeCompensation" c
          WHERE c.id = e.compensation_id
            AND c."effectiveTo" IS NOT NULL
        )
        ORDER BY e.compensation_id
        LIMIT 20
      ) s;
      RAISE EXCEPTION
        'unexpected compensation end evidence; count=%; compensation ids: %',
        bad_count, bad_ids;
    END IF;

    SELECT COUNT(*) INTO bad_count
    FROM "EmployeeCompensation" c
    WHERE c."effectiveTo" IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM chora_compensation_end_evidence e
        WHERE e.compensation_id = c.id
      );
    IF bad_count > 0 THEN
      SELECT string_agg(id, ', ' ORDER BY id) INTO bad_ids
      FROM (
        SELECT c.id
        FROM "EmployeeCompensation" c
        WHERE c."effectiveTo" IS NOT NULL
          AND NOT EXISTS (
            SELECT 1
            FROM chora_compensation_end_evidence e
            WHERE e.compensation_id = c.id
          )
        ORDER BY c.id
        LIMIT 20
      ) s;
      RAISE EXCEPTION
        'missing compensation end evidence; count=%; compensation ids: %',
        bad_count, bad_ids;
    END IF;

    SELECT COUNT(*) INTO bad_count
    FROM "EmployeeCompensation" c
    JOIN chora_compensation_end_evidence e ON e.compensation_id = c.id
    WHERE c."effectiveTo" IS DISTINCT FROM e.original_effective_to;
    IF bad_count > 0 THEN
      SELECT string_agg(s.id, ', ' ORDER BY s.id) INTO bad_ids
      FROM (
        SELECT c.id
        FROM "EmployeeCompensation" c
        JOIN chora_compensation_end_evidence e ON e.compensation_id = c.id
        WHERE c."effectiveTo" IS DISTINCT FROM e.original_effective_to
        ORDER BY c.id
        LIMIT 20
      ) s;
      RAISE EXCEPTION
        'compensation evidence original effectiveTo does not match; count=%; compensation ids: %',
        bad_count, bad_ids;
    END IF;

    SELECT COUNT(*) INTO bad_count
    FROM "EmployeeCompensation" c
    JOIN chora_compensation_end_evidence e ON e.compensation_id = c.id
    WHERE c."effectiveFrom" IS DISTINCT FROM e.original_effective_from
       OR c."updatedAt" IS DISTINCT FROM e.source_updated_at;
    IF bad_count > 0 THEN
      SELECT string_agg(s.id, ', ' ORDER BY s.id) INTO bad_ids
      FROM (
        SELECT c.id
        FROM "EmployeeCompensation" c
        JOIN chora_compensation_end_evidence e ON e.compensation_id = c.id
        WHERE c."effectiveFrom" IS DISTINCT FROM e.original_effective_from
           OR c."updatedAt" IS DISTINCT FROM e.source_updated_at
        ORDER BY c.id
        LIMIT 20
      ) s;
      RAISE EXCEPTION
        'compensation row changed after its evidence was recorded; count=%; compensation ids: %',
        bad_count, bad_ids;
    END IF;

    SELECT COUNT(*) INTO bad_count
    FROM chora_compensation_end_evidence
    WHERE attested_by IS NULL OR btrim(attested_by) = '';
    IF bad_count > 0 THEN
      SELECT string_agg(compensation_id, ', ' ORDER BY compensation_id) INTO bad_ids
      FROM (
        SELECT compensation_id
        FROM chora_compensation_end_evidence
        WHERE attested_by IS NULL OR btrim(attested_by) = ''
        ORDER BY compensation_id
        LIMIT 20
      ) s;
      RAISE EXCEPTION
        'compensation end evidence requires an operator; count=%; compensation ids: %',
        bad_count, bad_ids;
    END IF;

    SELECT COUNT(*) INTO bad_count
    FROM chora_compensation_end_evidence
    WHERE evidence_source IS NULL
       OR evidence_source NOT IN (
            'compensation_agreement', 'payroll_record', 'historical_export'
          )
       OR evidence_reference IS NULL
       OR btrim(evidence_reference) = ''
       OR lower(btrim(evidence_reference)) IN (
            'legacy_inclusive', 'inclusive', 'chain shape', 'legacy inclusive',
            'legacy inclusive chain', 'database chain'
          )
       OR position(compensation_id IN evidence_reference) = 0;
    IF bad_count > 0 THEN
      SELECT string_agg(compensation_id, ', ' ORDER BY compensation_id) INTO bad_ids
      FROM (
        SELECT compensation_id
        FROM chora_compensation_end_evidence
        WHERE evidence_source IS NULL
       OR evidence_source NOT IN (
                'compensation_agreement', 'payroll_record', 'historical_export'
              )
           OR evidence_reference IS NULL
           OR btrim(evidence_reference) = ''
           OR lower(btrim(evidence_reference)) IN (
                'legacy_inclusive', 'inclusive', 'chain shape', 'legacy inclusive',
                'legacy inclusive chain', 'database chain'
              )
           OR position(compensation_id IN evidence_reference) = 0
        ORDER BY compensation_id
        LIMIT 20
      ) s;
      RAISE EXCEPTION
        'compensation end evidence requires an independently reviewed source reference; count=%; compensation ids: %',
        bad_count, bad_ids;
    END IF;

    SELECT COUNT(*) INTO bad_count
    FROM chora_compensation_end_evidence
    WHERE attested_at IS NULL
       OR attested_at > clock_timestamp()
       OR attested_at <= clock_timestamp() - INTERVAL '24 hours';
    IF bad_count > 0 THEN
      SELECT string_agg(compensation_id, ', ' ORDER BY compensation_id) INTO bad_ids
      FROM (
        SELECT compensation_id
        FROM chora_compensation_end_evidence
        WHERE attested_at IS NULL
           OR attested_at > clock_timestamp()
           OR attested_at <= clock_timestamp() - INTERVAL '24 hours'
        ORDER BY compensation_id
        LIMIT 20
      ) s;
      RAISE EXCEPTION
        'compensation end evidence is stale or in the future; count=%; compensation ids: %',
        bad_count, bad_ids;
    END IF;

    SELECT COUNT(*) INTO evidence_count FROM chora_compensation_end_evidence;
    SELECT COUNT(DISTINCT compensation_id) INTO distinct_count
    FROM chora_compensation_end_evidence;
    IF evidence_count <> closed_count OR distinct_count <> closed_count THEN
      RAISE EXCEPTION
        'compensation end evidence set does not match the rows to be shifted; evidence count=%; closed count=%',
        evidence_count, closed_count;
    END IF;

    UPDATE "EmployeeCompensation" c
    SET "effectiveTo" = c."effectiveTo" + INTERVAL '1 day'
    FROM chora_compensation_end_evidence e
    WHERE e.compensation_id = c.id
      AND c."effectiveTo" IS NOT NULL
      AND c."effectiveTo" = e.original_effective_to
      AND c."effectiveFrom" = e.original_effective_from
      AND c."updatedAt" = e.source_updated_at;
    GET DIAGNOSTICS shifted = ROW_COUNT;
    IF shifted <> closed_count THEN
      RAISE EXCEPTION
        'compensation date conversion shifted a different set than the attested rows; shifted=%; closed=%',
        shifted, closed_count;
    END IF;
  END IF;
END $$;

ALTER TABLE "EmployeeCompensation"
  ADD CONSTRAINT "EmployeeCompensation_range_chk"
  CHECK ("effectiveTo" IS NULL OR "effectiveFrom" < "effectiveTo");

ALTER TABLE "EmployeeCompensation"
  ADD CONSTRAINT "EmployeeCompensation_id_effectiveFrom_key"
  UNIQUE ("id", "effectiveFrom");

ALTER TABLE "EmployeeCompensation"
  ADD CONSTRAINT "EmployeeCompensation_no_overlap"
  EXCLUDE USING gist (
    "schoolId" WITH =,
    "userId" WITH =,
    daterange("effectiveFrom", "effectiveTo", '[)') WITH &&
  );

CREATE TABLE "EmployeeBranchAllocation" (
    "id" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EmployeeBranchAllocation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "EmployeeBranchAllocation_range_chk"
      CHECK ("effectiveTo" IS NULL OR "effectiveFrom" < "effectiveTo")
);

CREATE INDEX "EmployeeBranchAllocation_school_user_from_idx"
  ON "EmployeeBranchAllocation"("schoolId", "userId", "effectiveFrom");

ALTER TABLE "EmployeeBranchAllocation"
  ADD CONSTRAINT "EmployeeBranchAllocation_school_fkey"
  FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "EmployeeBranchAllocation"
  ADD CONSTRAINT "EmployeeBranchAllocation_user_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "EmployeeBranchAllocation"
  ADD CONSTRAINT "EmployeeBranchAllocation_id_effectiveFrom_key"
  UNIQUE ("id", "effectiveFrom");

ALTER TABLE "EmployeeBranchAllocation"
  ADD CONSTRAINT "EmployeeBranchAllocation_no_overlap"
  EXCLUDE USING gist (
    "schoolId" WITH =,
    "userId" WITH =,
    daterange("effectiveFrom", "effectiveTo", '[)') WITH &&
  );

CREATE TABLE "EmployeeBranchAllocationLine" (
    "id" TEXT NOT NULL,
    "allocationId" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "weightBp" INTEGER NOT NULL,
    CONSTRAINT "EmployeeBranchAllocationLine_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "EmployeeBranchAllocationLine_weight_chk"
      CHECK ("weightBp" > 0 AND "weightBp" <= 10000)
);

CREATE UNIQUE INDEX "EmployeeBranchAllocationLine_allocation_branch_key"
  ON "EmployeeBranchAllocationLine"("allocationId", "branchId");

ALTER TABLE "EmployeeBranchAllocationLine"
  ADD CONSTRAINT "EmployeeBranchAllocationLine_allocation_fkey"
  FOREIGN KEY ("allocationId") REFERENCES "EmployeeBranchAllocation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "EmployeeBranchAllocationLine"
  ADD CONSTRAINT "EmployeeBranchAllocationLine_branch_fkey"
  FOREIGN KEY ("branchId", "schoolId") REFERENCES "Branch"("id", "schoolId") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "EmployeeBranchAllocation" ("id", "schoolId", "userId", "effectiveFrom", "effectiveTo")
SELECT 'eba_' || substr(md5(c."schoolId" || ':' || c."userId"), 1, 20),
       c."schoolId",
       c."userId",
       MIN(c."effectiveFrom"),
       NULL
FROM "EmployeeCompensation" c
GROUP BY c."schoolId", c."userId";

INSERT INTO "EmployeeBranchAllocationLine" ("id", "allocationId", "schoolId", "branchId", "weightBp")
SELECT 'ebl_' || substr(md5(a.id), 1, 20), a.id, a."schoolId", b.id, 10000
FROM "EmployeeBranchAllocation" a
JOIN "Branch" b ON b."schoolId" = a."schoolId" AND b."isDefault";

ALTER TABLE "PayrollEmployeeSnapshot" ADD COLUMN "payPeriodId" TEXT;
ALTER TABLE "PayrollEmployeeSnapshot" ADD COLUMN "paySlot" TEXT NOT NULL DEFAULT 'primary';
ALTER TABLE "PayrollEmployeeSnapshot" ADD COLUMN "compensationId" TEXT;
ALTER TABLE "PayrollEmployeeSnapshot" ADD COLUMN "compensationEffectiveFrom" DATE;
ALTER TABLE "PayrollEmployeeSnapshot" ADD COLUMN "sourceAllocationId" TEXT;
ALTER TABLE "PayrollEmployeeSnapshot" ADD COLUMN "sourceAllocationEffectiveFrom" DATE;

UPDATE "PayrollEmployeeSnapshot" s
SET "payPeriodId" = r."periodId"
FROM "PayrollRun" r
WHERE r.id = s."runId";

ALTER TABLE "PayrollEmployeeSnapshot" ALTER COLUMN "payPeriodId" SET NOT NULL;

ALTER TABLE "PayrollEmployeeSnapshot" DROP CONSTRAINT "PayrollEmployeeSnapshot_runId_fkey";

ALTER TABLE "PayrollEmployeeSnapshot"
  ADD CONSTRAINT "PayrollEmployeeSnapshot_run_period_fkey"
  FOREIGN KEY ("runId", "payPeriodId") REFERENCES "PayrollRun"("id", "periodId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PayrollEmployeeSnapshot"
  ADD CONSTRAINT "PayrollEmployeeSnapshot_source_pair_chk"
  CHECK (
    ("compensationId" IS NULL) = ("compensationEffectiveFrom" IS NULL)
    AND ("sourceAllocationId" IS NULL) = ("sourceAllocationEffectiveFrom" IS NULL)
  );

ALTER TABLE "PayrollEmployeeSnapshot"
  ADD CONSTRAINT "PayrollEmployeeSnapshot_compensation_fkey"
  FOREIGN KEY ("compensationId", "compensationEffectiveFrom")
  REFERENCES "EmployeeCompensation"("id", "effectiveFrom") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PayrollEmployeeSnapshot"
  ADD CONSTRAINT "PayrollEmployeeSnapshot_allocation_fkey"
  FOREIGN KEY ("sourceAllocationId", "sourceAllocationEffectiveFrom")
  REFERENCES "EmployeeBranchAllocation"("id", "effectiveFrom") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "PayrollSnapshot_one_primary_pay"
  ON "PayrollEmployeeSnapshot" ("payPeriodId", "userId")
  WHERE "paySlot" = 'primary';

CREATE TABLE "PayrollCostAllocation" (
    "id" TEXT NOT NULL,
    "snapshotId" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "weightBp" INTEGER NOT NULL,
    "employerCents" INTEGER NOT NULL,
    CONSTRAINT "PayrollCostAllocation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PayrollCostAllocation_weight_chk" CHECK ("weightBp" > 0 AND "weightBp" <= 10000),
    CONSTRAINT "PayrollCostAllocation_cents_chk" CHECK ("employerCents" >= 0)
);

CREATE UNIQUE INDEX "PayrollCostAllocation_snapshot_branch_key"
  ON "PayrollCostAllocation"("snapshotId", "branchId");

ALTER TABLE "PayrollCostAllocation"
  ADD CONSTRAINT "PayrollCostAllocation_snapshot_fkey"
  FOREIGN KEY ("snapshotId") REFERENCES "PayrollEmployeeSnapshot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PayrollCostAllocation"
  ADD CONSTRAINT "PayrollCostAllocation_branch_fkey"
  FOREIGN KEY ("branchId", "schoolId") REFERENCES "Branch"("id", "schoolId") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION enforce_one_default_branch()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  sid text;
  n int;
BEGIN
  IF TG_TABLE_NAME = 'School' THEN
    sid := NEW.id;
  ELSE
    sid := COALESCE(NEW."schoolId", OLD."schoolId");
  END IF;
  SELECT COUNT(*) INTO n FROM "Branch" WHERE "schoolId" = sid AND "isDefault";
  IF n <> 1 THEN
    RAISE EXCEPTION 'school % must have exactly one default branch', sid;
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER school_has_default_branch
AFTER INSERT ON "School"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_one_default_branch();

CREATE CONSTRAINT TRIGGER branch_default_count
AFTER INSERT OR UPDATE OR DELETE ON "Branch"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_one_default_branch();

CREATE OR REPLACE FUNCTION enforce_payment_reservation_state()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  pid text;
BEGIN
  IF TG_TABLE_NAME = 'Payment' THEN
    pid := COALESCE(NEW.id, OLD.id);
  ELSE
    pid := COALESCE(NEW."paymentId", OLD."paymentId");
  END IF;
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'Payment' THEN
    IF OLD.id IS DISTINCT FROM NEW.id THEN
      PERFORM check_one_payment_reservation(OLD.id);
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD."paymentId" IS DISTINCT FROM NEW."paymentId" THEN
      PERFORM check_one_payment_reservation(OLD."paymentId");
    END IF;
  END IF;
  PERFORM check_one_payment_reservation(pid);
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION check_one_payment_reservation(pid text)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  st "PaymentStatus";
  amt int;
  hold_sum int;
  hold_count int;
  alloc_sum int;
  alloc_count int;
BEGIN
  SELECT status, "amountCents" INTO st, amt FROM "Payment" WHERE id = pid;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT COALESCE(SUM("amountCents"), 0), COUNT(*)
    INTO hold_sum, hold_count
  FROM "PaymentFeeHold" WHERE "paymentId" = pid;
  SELECT COALESCE(SUM("amountCents"), 0), COUNT(*)
    INTO alloc_sum, alloc_count
  FROM "PaymentAllocation" WHERE "paymentId" = pid;
  IF st = 'PENDING' THEN
    IF alloc_count <> 0 OR hold_count < 1 OR hold_sum <> amt THEN
      RAISE EXCEPTION 'pending payment must have holds equal to its amount and no allocations';
    END IF;
  ELSIF st = 'COMPLETED' THEN
    IF hold_count <> 0 OR alloc_count < 1 OR alloc_sum <> amt THEN
      RAISE EXCEPTION 'completed payment must have allocations equal to its amount and no holds';
    END IF;
  ELSIF st = 'FAILED' THEN
    IF alloc_count <> 0 OR hold_count <> 0 THEN
      RAISE EXCEPTION 'failed payment must have no holds or allocations';
    END IF;
  END IF;
END;
$$;

CREATE CONSTRAINT TRIGGER payment_state_on_payment
AFTER INSERT OR UPDATE OR DELETE ON "Payment"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_payment_reservation_state();

CREATE CONSTRAINT TRIGGER payment_state_on_hold
AFTER INSERT OR UPDATE OR DELETE ON "PaymentFeeHold"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_payment_reservation_state();

CREATE CONSTRAINT TRIGGER payment_state_on_allocation
AFTER INSERT OR UPDATE OR DELETE ON "PaymentAllocation"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_payment_reservation_state();

CREATE OR REPLACE FUNCTION enforce_hold_target()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  installment_count int;
BEGIN
  IF NEW."amountCents" < 1 THEN
    RAISE EXCEPTION 'hold amount must be positive';
  END IF;
  SELECT COUNT(*) INTO installment_count
  FROM "FeeInstallment" WHERE "studentFeeId" = NEW."studentFeeId";
  IF installment_count > 0 AND NEW."installmentId" IS NULL THEN
    RAISE EXCEPTION 'a fee with installments requires an installment hold';
  END IF;
  IF installment_count = 0 AND NEW."installmentId" IS NOT NULL THEN
    RAISE EXCEPTION 'a fee without installments requires a fee-level hold';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER payment_fee_hold_target
BEFORE INSERT OR UPDATE ON "PaymentFeeHold"
FOR EACH ROW
EXECUTE FUNCTION enforce_hold_target();

CREATE OR REPLACE FUNCTION enforce_allocation_target()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  inst_fee text;
  fee_school text;
  fee_student text;
  pay_school text;
  pay_student text;
BEGIN
  IF NEW."studentFeeId" IS NULL AND NEW."installmentId" IS NULL THEN
    RAISE EXCEPTION 'allocation requires a fee or installment';
  END IF;
  IF NEW."installmentId" IS NOT NULL THEN
    SELECT "studentFeeId" INTO inst_fee FROM "FeeInstallment" WHERE id = NEW."installmentId";
    IF inst_fee IS NULL THEN
      RAISE EXCEPTION 'installment not found';
    END IF;
    IF NEW."studentFeeId" IS NOT NULL AND NEW."studentFeeId" <> inst_fee THEN
      RAISE EXCEPTION 'installment does not belong to the fee';
    END IF;
    NEW."studentFeeId" := inst_fee;
  END IF;
  SELECT "schoolId", "studentProfileId" INTO fee_school, fee_student
  FROM "StudentFee" WHERE id = NEW."studentFeeId";
  SELECT "schoolId", "studentProfileId" INTO pay_school, pay_student
  FROM "Payment" WHERE id = NEW."paymentId";
  IF fee_school IS NULL OR fee_school <> pay_school OR fee_student <> pay_student THEN
    RAISE EXCEPTION 'allocation fee must belong to the payment school and student';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER payment_allocation_target
BEFORE INSERT OR UPDATE ON "PaymentAllocation"
FOR EACH ROW
EXECUTE FUNCTION enforce_allocation_target();

CREATE OR REPLACE FUNCTION enforce_fee_capacity()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  fee text;
  due int;
  paid int;
  reserved int;
  collected int;
  inst record;
BEGIN
  IF TG_TABLE_NAME = 'StudentFee' THEN
    fee := COALESCE(NEW.id, OLD.id);
  ELSIF TG_TABLE_NAME = 'FeeInstallment' THEN
    fee := COALESCE(NEW."studentFeeId", OLD."studentFeeId");
  ELSIF TG_TABLE_NAME = 'PaymentFeeHold' THEN
    fee := COALESCE(NEW."studentFeeId", OLD."studentFeeId");
  ELSE
    fee := COALESCE(NEW."studentFeeId", OLD."studentFeeId");
    IF fee IS NULL AND COALESCE(NEW."installmentId", OLD."installmentId") IS NOT NULL THEN
      SELECT "studentFeeId" INTO fee
      FROM "FeeInstallment"
      WHERE id = COALESCE(NEW."installmentId", OLD."installmentId");
    END IF;
  END IF;
  IF fee IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT "amountDueCents", "paidAmountCents" INTO due, paid
  FROM "StudentFee" WHERE id = fee;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(SUM("amountCents"), 0) INTO reserved
  FROM "PaymentFeeHold" WHERE "studentFeeId" = fee;

  SELECT COALESCE(SUM(a."amountCents"), 0) INTO collected
  FROM "PaymentAllocation" a
  JOIN "Payment" p ON p.id = a."paymentId"
  WHERE p.status = 'COMPLETED'
    AND (
      a."studentFeeId" = fee
      OR a."installmentId" IN (SELECT id FROM "FeeInstallment" WHERE "studentFeeId" = fee)
    );

  IF paid + reserved > due OR collected > due THEN
    RAISE EXCEPTION 'fee % collections and holds exceed the amount due', fee;
  END IF;

  FOR inst IN
    SELECT i.id, i."amountCents" AS due_cents, i."paidAmountCents" AS paid_cents
    FROM "FeeInstallment" i
    WHERE i."studentFeeId" = fee
  LOOP
    SELECT COALESCE(SUM("amountCents"), 0) INTO reserved
    FROM "PaymentFeeHold" WHERE "installmentId" = inst.id;
    SELECT COALESCE(SUM(a."amountCents"), 0) INTO collected
    FROM "PaymentAllocation" a
    JOIN "Payment" p ON p.id = a."paymentId"
    WHERE p.status = 'COMPLETED' AND a."installmentId" = inst.id;
    IF inst.paid_cents + reserved > inst.due_cents OR collected > inst.due_cents THEN
      RAISE EXCEPTION 'installment % collections and holds exceed its amount', inst.id;
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER fee_capacity_on_hold
AFTER INSERT OR UPDATE OR DELETE ON "PaymentFeeHold"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_fee_capacity();

CREATE CONSTRAINT TRIGGER fee_capacity_on_allocation
AFTER INSERT OR UPDATE OR DELETE ON "PaymentAllocation"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_fee_capacity();

CREATE CONSTRAINT TRIGGER fee_capacity_on_fee
AFTER UPDATE OF "paidAmountCents", "amountDueCents", "branchId" ON "StudentFee"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_fee_capacity();

CREATE CONSTRAINT TRIGGER fee_capacity_on_installment
AFTER UPDATE OF "paidAmountCents", "amountCents" ON "FeeInstallment"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_fee_capacity();

CREATE OR REPLACE FUNCTION prevent_fee_branch_reassignment()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."branchId" IS NOT DISTINCT FROM OLD."branchId" THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM "PaymentFeeHold" WHERE "studentFeeId" = OLD.id) THEN
    RAISE EXCEPTION 'fee branch cannot change while a payment hold exists';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM "PaymentAllocation" a
    JOIN "Payment" p ON p.id = a."paymentId"
    WHERE p.status = 'COMPLETED' AND a."studentFeeId" = OLD.id
  ) THEN
    RAISE EXCEPTION 'fee branch cannot change after a completed allocation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER student_fee_branch_guard
BEFORE UPDATE OF "branchId" ON "StudentFee"
FOR EACH ROW
EXECUTE FUNCTION prevent_fee_branch_reassignment();

CREATE OR REPLACE FUNCTION enforce_version_contiguity()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  sid text;
  uid text;
  prev_to date;
  rec record;
BEGIN
  IF TG_TABLE_NAME = 'EmployeeCompensation' THEN
    sid := COALESCE(NEW."schoolId", OLD."schoolId");
    uid := COALESCE(NEW."userId", OLD."userId");
    prev_to := NULL;
    FOR rec IN
      SELECT "effectiveFrom" AS from_date, "effectiveTo" AS to_date
      FROM "EmployeeCompensation"
      WHERE "schoolId" = sid AND "userId" = uid
      ORDER BY "effectiveFrom"
    LOOP
      IF prev_to IS NOT NULL AND prev_to <> rec.from_date THEN
        RAISE EXCEPTION 'compensation versions must abut without an internal gap';
      END IF;
      IF prev_to IS NULL AND rec.from_date IS NOT NULL AND FALSE THEN
        NULL;
      END IF;
      prev_to := rec.to_date;
    END LOOP;
  ELSE
    sid := COALESCE(NEW."schoolId", OLD."schoolId");
    uid := COALESCE(NEW."userId", OLD."userId");
    prev_to := NULL;
    FOR rec IN
      SELECT "effectiveFrom" AS from_date, "effectiveTo" AS to_date
      FROM "EmployeeBranchAllocation"
      WHERE "schoolId" = sid AND "userId" = uid
      ORDER BY "effectiveFrom"
    LOOP
      IF prev_to IS NOT NULL AND prev_to <> rec.from_date THEN
        RAISE EXCEPTION 'allocation versions must abut without an internal gap';
      END IF;
      prev_to := rec.to_date;
    END LOOP;
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER compensation_contiguity
AFTER INSERT OR UPDATE OR DELETE ON "EmployeeCompensation"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_version_contiguity();

CREATE CONSTRAINT TRIGGER allocation_contiguity
AFTER INSERT OR UPDATE OR DELETE ON "EmployeeBranchAllocation"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_version_contiguity();

CREATE OR REPLACE FUNCTION enforce_allocation_weight_sum()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  version_id text;
  total int;
BEGIN
  version_id := COALESCE(NEW."allocationId", OLD."allocationId");
  IF NOT EXISTS (SELECT 1 FROM "EmployeeBranchAllocation" WHERE id = version_id) THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(SUM("weightBp"), 0) INTO total
  FROM "EmployeeBranchAllocationLine"
  WHERE "allocationId" = version_id;
  IF total <> 10000 THEN
    RAISE EXCEPTION 'branch weights for % must sum to 10000', version_id;
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER allocation_weight_sum
AFTER INSERT OR UPDATE OR DELETE ON "EmployeeBranchAllocationLine"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_allocation_weight_sum();

CREATE OR REPLACE FUNCTION snapshot_refs_source(source_id text, source_kind text)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM "PayrollEmployeeSnapshot" s
    WHERE (source_kind = 'compensation' AND s."compensationId" = source_id)
       OR (source_kind = 'allocation' AND s."sourceAllocationId" = source_id)
  );
$$;

CREATE OR REPLACE FUNCTION max_snapshot_period_end(source_id text, source_kind text)
RETURNS date
LANGUAGE sql
STABLE
AS $$
  SELECT MAX(per."endDate")
  FROM "PayrollEmployeeSnapshot" s
  JOIN "PayrollRun" r ON r.id = s."runId"
  JOIN "PayrollPeriod" per ON per.id = r."periodId"
  WHERE (source_kind = 'compensation' AND s."compensationId" = source_id)
     OR (source_kind = 'allocation' AND s."sourceAllocationId" = source_id);
$$;

CREATE OR REPLACE FUNCTION guard_compensation_version()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  bound date;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF snapshot_refs_source(OLD.id, 'compensation') THEN
      RAISE EXCEPTION 'compensation version referenced by payroll cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;
  IF snapshot_refs_source(OLD.id, 'compensation') THEN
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

CREATE TRIGGER compensation_version_guard
BEFORE UPDATE OR DELETE ON "EmployeeCompensation"
FOR EACH ROW
EXECUTE FUNCTION guard_compensation_version();

CREATE OR REPLACE FUNCTION guard_compensation_lines()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  version_id text;
BEGIN
  version_id := COALESCE(NEW."compensationId", OLD."compensationId");
  IF snapshot_refs_source(version_id, 'compensation') THEN
    RAISE EXCEPTION 'compensation lines used by payroll are immutable';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER compensation_line_guard
BEFORE INSERT OR UPDATE OR DELETE ON "EmployeeCompensationLine"
FOR EACH ROW
EXECUTE FUNCTION guard_compensation_lines();

CREATE OR REPLACE FUNCTION guard_allocation_version()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  bound date;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF snapshot_refs_source(OLD.id, 'allocation') THEN
      RAISE EXCEPTION 'allocation version referenced by payroll cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;
  IF snapshot_refs_source(OLD.id, 'allocation') THEN
    IF NEW."schoolId" IS DISTINCT FROM OLD."schoolId"
       OR NEW."userId" IS DISTINCT FROM OLD."userId"
       OR NEW."effectiveFrom" IS DISTINCT FROM OLD."effectiveFrom"
    THEN
      RAISE EXCEPTION 'protected allocation fields are immutable';
    END IF;
    IF NEW."effectiveTo" IS DISTINCT FROM OLD."effectiveTo" THEN
      bound := max_snapshot_period_end(OLD.id, 'allocation');
      IF NEW."effectiveTo" IS NULL
         OR NEW."effectiveTo" <= NEW."effectiveFrom"
         OR (bound IS NOT NULL AND NEW."effectiveTo" <= bound) THEN
        RAISE EXCEPTION 'effectiveTo cannot move across a payroll period that uses this allocation';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER allocation_version_guard
BEFORE UPDATE OR DELETE ON "EmployeeBranchAllocation"
FOR EACH ROW
EXECUTE FUNCTION guard_allocation_version();

CREATE OR REPLACE FUNCTION guard_allocation_lines()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  version_id text;
BEGIN
  version_id := COALESCE(NEW."allocationId", OLD."allocationId");
  IF snapshot_refs_source(version_id, 'allocation') THEN
    RAISE EXCEPTION 'allocation lines used by payroll are immutable';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER allocation_line_guard
BEFORE INSERT OR UPDATE OR DELETE ON "EmployeeBranchAllocationLine"
FOR EACH ROW
EXECUTE FUNCTION guard_allocation_lines();

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "EmployeeCompensation" a
    JOIN "EmployeeCompensation" b
      ON a."schoolId" = b."schoolId"
     AND a."userId" = b."userId"
     AND a."effectiveFrom" < b."effectiveFrom"
     AND NOT EXISTS (
       SELECT 1 FROM "EmployeeCompensation" m
       WHERE m."schoolId" = a."schoolId"
         AND m."userId" = a."userId"
         AND m."effectiveFrom" > a."effectiveFrom"
         AND m."effectiveFrom" < b."effectiveFrom"
     )
    WHERE a."effectiveTo" IS NULL OR a."effectiveTo" <> b."effectiveFrom"
  ) THEN
    RAISE EXCEPTION 'compensation versions have an internal gap';
  END IF;
END $$;

COMMIT;
