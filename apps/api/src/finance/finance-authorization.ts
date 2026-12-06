import { permissionMatches } from '../common/permissions/permission-catalog';
import { SchoolPermission } from '../common/permissions/school-permissions';

export type FinanceActor = {
  id: string;
  role: string;
  schoolId: string;
  permissions: readonly string[];
};

export type FinanceAccessDecision = 'allow' | 'forbidden' | 'not-found';

function canReadFinance(permissions: readonly string[]): boolean {
  return permissionMatches([...permissions], SchoolPermission.FINANCE_READ);
}

/**
 * Student finance summary.
 * Admin, staff, and teacher need finance.read in this school.
 * Parents only see linked children. Students only see their own profile.
 * The teacher role alone does not grant access.
 */
export function studentSummaryDecision(input: {
  actor: FinanceActor;
  student: { schoolId: string; userId: string } | null;
  parentLinked: boolean;
}): FinanceAccessDecision {
  const { actor, student, parentLinked } = input;
  if (!student || student.schoolId !== actor.schoolId) return 'not-found';
  if (actor.role === 'admin' || actor.role === 'staff' || actor.role === 'teacher') {
    return canReadFinance(actor.permissions) ? 'allow' : 'forbidden';
  }
  if (actor.role === 'student') {
    return student.userId === actor.id ? 'allow' : 'not-found';
  }
  if (actor.role === 'parent') {
    return parentLinked ? 'allow' : 'not-found';
  }
  return 'not-found';
}

/**
 * Payment receipt.
 * A parent must be linked to the paying student. Staff and admin need
 * finance.read. A missing payment and a cross-school id are not-found.
 */
export function receiptDecision(input: {
  actor: FinanceActor;
  payment: { schoolId: string; studentProfileId: string } | null;
  parentLinked: boolean;
}): FinanceAccessDecision {
  const { actor, payment, parentLinked } = input;
  if (!payment || payment.schoolId !== actor.schoolId) return 'not-found';
  if (actor.role === 'parent') {
    return parentLinked ? 'allow' : 'not-found';
  }
  if (actor.role === 'admin' || actor.role === 'staff') {
    return canReadFinance(actor.permissions) ? 'allow' : 'forbidden';
  }
  return 'not-found';
}
