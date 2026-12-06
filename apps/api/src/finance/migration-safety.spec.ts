import { readFileSync } from 'fs';
import { join } from 'path';

const migrations = join(__dirname, '../../prisma/migrations');

function sql(folder: string): string {
  return readFileSync(join(migrations, folder, 'migration.sql'), 'utf8');
}

function executable(source: string): string {
  return source
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
}

/*
Disposable PostgreSQL cases for a later approved cluster. Not executed here.
Use a fresh database, apply migrations before the Phase 2 files, then insert
fixtures and run only `prisma migrate deploy`. Do not use db push.

1. Missing row evidence: one closed compensation end and no
   chora_compensation_end_evidence table. Preconditions abort with
   "chora_compensation_end_evidence is missing". effectiveTo is unchanged.
2. Missing row: table exists, evidence omits that compensation id. Abort
   "missing compensation end evidence" and name the id. Date unchanged.
3. Incorrect original effectiveTo: evidence row for the id with a different
   original_effective_to. Abort "original effectiveTo does not match".
4. Duplicate evidence: two rows for one compensation id. Abort
   "duplicate compensation end evidence".
5. Unexpected id: evidence for an open-ended compensation id, or for an id
   that does not exist, while every closed id is also attested. Abort
   "unexpected compensation end evidence".
6. Stale evidence: attested_at 25 hours old, and a second run with
   attested_at 2 hours in the future. Abort
   "stale or in the future". Then set updatedAt on the compensation row
   after evidence was copied. Abort
   "changed after its evidence was recorded".
7. One-day exclusive hole: effectiveTo of 2024-02-01 and the next range
   starting 2024-02-02, with no evidence. Chain shape passes and evidence
   is missing, so the date is not shifted. A blanket legacy_inclusive row
   in any other table also does not shift it.
8. Valid inclusive chain: closed ends abut the next start by one day, each
   closed id has one fresh evidence row whose original dates and updatedAt
   match, evidence_source is compensation_agreement, payroll_record, or
   historical_export, and evidence_reference contains that compensation id.
   Each closed effectiveTo increases by one day once. Open ends stay null.
   Amounts are unchanged. EmployeeBranchAllocation.effectiveTo stays null.
   EmploymentHistory dates are unchanged.
9. Historical protected versions: an approved snapshot with a null
   compensationId, covering a reviewed inclusive range. After the attested
   shift, snapshot amounts and the null source id are unchanged, the
   covering version is history-locked, unsourced_protected_period_end
   returns the period end, and shortening that effectiveTo onto the period
   is rejected. A later unlocked successor can still be inserted.
*/
describe('phase 2 migration safety', () => {
  const preconditions = sql('20261205185900_finance_payroll_preconditions');
  const foundation = sql('20261205190000_finance_payroll_foundation');
  const phase2c = sql('20261205210000_phase2c_integrity');
  const phase2d = sql('20261205223000_phase2d_history_lock_bound');

  it('aborts on pending payments and does not change them', () => {
    for (const file of [preconditions, foundation]) {
      expect(file).toContain(
        'pending payments must be approved or rejected in the current application before migration',
      );
      expect(file).toContain('pending payment already has allocations');
      expect(file).not.toMatch(/UPDATE\s+"Payment"/i);
      expect(file).not.toContain("SET status = 'FAILED'");
    }
    expect(foundation).toContain("SET LOCAL lock_timeout = '5s'");
    expect(foundation).toContain('LOCK TABLE "Payment" IN SHARE ROW EXCLUSIVE MODE');
    expect(foundation.indexOf('BEGIN;')).toBeLessThan(foundation.indexOf('lock_timeout'));
    expect(foundation.indexOf('lock_timeout')).toBeLessThan(foundation.indexOf('CREATE EXTENSION'));
    expect(foundation.lastIndexOf('COMMIT;')).toBeGreaterThan(foundation.indexOf('lock_timeout'));
  });

  it('shifts a closed compensation end only when that row has matching evidence', () => {
    const required = [
      'missing compensation end evidence',
      'compensation evidence original effectiveTo does not match',
      'duplicate compensation end evidence',
      'unexpected compensation end evidence',
      'compensation end evidence is stale or in the future',
      'compensation row changed after its evidence was recorded',
      'compensation end evidence requires an operator',
      'compensation end evidence requires an independently reviewed source reference',
      'compensation end evidence set does not match the rows to be shifted',
      'compensation chain is not a legacy inclusive abutment',
      'inverted employee compensation range',
      'employee compensation effectiveTo cannot be incremented',
      "INTERVAL '24 hours'",
      'position(compensation_id IN evidence_reference) = 0',
      'c."updatedAt" IS DISTINCT FROM e.source_updated_at',
    ];
    for (const file of [preconditions, foundation]) {
      for (const phrase of required) {
        expect(file).toContain(phrase);
      }
      const live = executable(file);
      expect(live).not.toMatch(/chora_migration_attestation/);
      expect(live).not.toMatch(/INSERT\s+INTO\s+chora_compensation_end_evidence/i);
      expect(live).not.toMatch(/CREATE\s+TABLE\s+chora_compensation_end_evidence/i);
      expect(live).not.toContain("attestation_value = 'legacy_inclusive'");
    }
    const shift = foundation.indexOf(
      'SET "effectiveTo" = c."effectiveTo" + INTERVAL \'1 day\'',
    );
    const evidence = foundation.indexOf('missing compensation end evidence');
    expect(evidence).toBeGreaterThan(0);
    expect(shift).toBeGreaterThan(evidence);
    expect(foundation).toContain(
      'LOCK TABLE chora_compensation_end_evidence IN SHARE ROW EXCLUSIVE MODE',
    );
    expect(foundation).toContain(
      'compensation date conversion shifted a different set than the attested rows',
    );
    expect((foundation.match(/UPDATE\s+"EmployeeCompensation"/gi) || []).length).toBe(1);
    expect(foundation).not.toContain('UPDATE "EmploymentHistory"');
    expect(foundation).not.toMatch(/UPDATE\s+"EmployeeBranchAllocation"/i);
    expect(foundation).toMatch(
      /INSERT INTO "EmployeeBranchAllocation"[\s\S]*MIN\(c\."effectiveFrom"\),\s*NULL/,
    );
    expect(preconditions).not.toMatch(/UPDATE\s+"EmployeeCompensation"/i);
  });

  it('keeps historical payroll and fee safeguards in the later migrations', () => {
    expect(phase2c).toContain('"historyLocked" = true');
    expect(phase2c).toContain('The snapshot was not linked or rewritten.');
    expect(phase2c).toContain('s."compensationId" IS NULL');
    expect(phase2c).not.toMatch(/SET\s+"compensationId"/i);
    expect(phase2c).toContain('Payment_chapa_provider_reference_key');
    expect(phase2c).toContain('reject_installment_after_fee_level_reservation');
    expect(phase2d).toContain('CREATE OR REPLACE FUNCTION unsourced_protected_period_end');
    expect(phase2d).toContain(
      'effectiveTo cannot uncover a protected payroll period whose compensation source is unknown',
    );
    expect(phase2d).not.toMatch(/UPDATE\s+"PayrollEmployeeSnapshot"/i);
    expect(foundation).toContain('EXCLUDE USING gist');
    expect(foundation).toContain('PayrollSnapshot_one_primary_pay');
    expect(foundation).toContain('CREATE EXTENSION btree_gist');
  });
});
