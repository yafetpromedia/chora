-- Read-only gate. A violation stops deploy before foundation objects are created.
-- This file does not update payments or compensation dates.
--
-- A closed EmployeeCompensation.effectiveTo is shifted only by the next
-- migration, and only when that specific compensation id has its own fresh
-- evidence row. Chain shape is not evidence. A one-day exclusive hole has the
-- same stored shape as inclusive abutment and is not shifted unless that row
-- was compared with an external source. A blanket legacy_inclusive statement
-- is not read and cannot authorize the shift.
--
-- Prisma Migrate has no parameter for this decision. In a separate session,
-- before `npx prisma migrate deploy`, create this table and insert one row
-- per closed compensation id after comparing that row with its source.
-- Do not add a unique constraint; this migration rejects duplicate ids.
-- Do not fill the table with a query of EmployeeCompensation alone.
-- This migration does not create the table and does not insert any row.
--
-- CREATE TABLE chora_compensation_end_evidence (
--   compensation_id text NOT NULL,
--   original_effective_from date NOT NULL,
--   original_effective_to date NOT NULL,
--   source_updated_at timestamp(3) NOT NULL,
--   attested_by text NOT NULL,
--   evidence_source text NOT NULL,
--   evidence_reference text NOT NULL,
--   attested_at timestamptz NOT NULL DEFAULT clock_timestamp()
-- );
-- evidence_source is compensation_agreement, payroll_record, or historical_export.
-- evidence_reference names that reviewed document and contains the compensation id.
-- Copy effectiveFrom, effectiveTo, and updatedAt from the row at review time.
-- attested_at must be under 24 hours old and not in the future.
-- Open-ended compensation rows are not attested and are not shifted.
--
-- INSERT INTO chora_compensation_end_evidence (
--   compensation_id, original_effective_from, original_effective_to,
--   source_updated_at, attested_by, evidence_source, evidence_reference
-- ) VALUES (
--   '<compensation id>',
--   DATE '<effectiveFrom copied from that row>',
--   DATE '<effectiveTo copied from that row>',
--   TIMESTAMP '<updatedAt copied from that row>',
--   '<operator name>',
--   'compensation_agreement',
--   'agreement <document id> compensation <compensation id>'
-- );
DO $$
DECLARE
  pending_count int;
  pending_ids text;
  pending_alloc_count int;
  pending_alloc_ids text;
  bad_count int;
  bad_ids text;
  closed_count int;
  evidence_count int;
  distinct_count int;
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

  SELECT COUNT(*) INTO bad_count
  FROM "EmployeeCompensation" a
  JOIN "EmployeeCompensation" b
    ON a."schoolId" = b."schoolId"
   AND a."userId" = b."userId"
   AND a.id < b.id
  WHERE a."effectiveFrom" <= COALESCE(b."effectiveTo", DATE '5874897-12-31')
    AND b."effectiveFrom" <= COALESCE(a."effectiveTo", DATE '5874897-12-31');
  IF bad_count > 0 THEN
    SELECT string_agg(id, ', ' ORDER BY id) INTO bad_ids
    FROM (
      SELECT DISTINCT a.id
      FROM "EmployeeCompensation" a
      JOIN "EmployeeCompensation" b
        ON a."schoolId" = b."schoolId"
       AND a."userId" = b."userId"
       AND a.id < b.id
      WHERE a."effectiveFrom" <= COALESCE(b."effectiveTo", DATE '5874897-12-31')
        AND b."effectiveFrom" <= COALESCE(a."effectiveTo", DATE '5874897-12-31')
      ORDER BY a.id
      LIMIT 20
    ) s;
    RAISE EXCEPTION
      'overlapping employee compensation ranges; count=%; compensation ids: %',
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
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "Payment" p
    LEFT JOIN "PaymentAllocation" a ON a."paymentId" = p.id
    WHERE p.status = 'COMPLETED'
    GROUP BY p.id, p."amountCents"
    HAVING COALESCE(SUM(a."amountCents"), 0) <> p."amountCents"
        OR COUNT(a.id) < 1
  ) THEN
    RAISE EXCEPTION 'completed payment allocations do not sum to the payment amount';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "PaymentAllocation"
    WHERE "studentFeeId" IS NULL AND "installmentId" IS NULL
  ) THEN
    RAISE EXCEPTION 'payment allocation without a fee or installment';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "PaymentAllocation" a
    JOIN "FeeInstallment" i ON i.id = a."installmentId"
    WHERE a."studentFeeId" IS NOT NULL
      AND a."studentFeeId" <> i."studentFeeId"
  ) THEN
    RAISE EXCEPTION 'payment allocation installment does not match its fee';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "PayrollEmployeeSnapshot" s
    JOIN "PayrollRun" r ON r.id = s."runId"
    GROUP BY r."periodId", s."userId"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'duplicate primary payroll snapshots for one person and period';
  END IF;
END $$;
