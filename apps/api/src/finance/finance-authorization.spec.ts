import { ExecutionContext, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY } from '../common/decorators/require-permissions.decorator';
import { ROLES_KEY } from '../common/decorators/roles.decorator';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import {
  expandPermissionPatterns,
} from '../common/permissions/permission-catalog';
import { DEFAULT_ROLE_TEMPLATES } from '../common/permissions/role-template.defaults';
import { SchoolPermission } from '../common/permissions/school-permissions';
import { ChapaWebhookController } from '../payments/chapa-webhook.controller';
import { PayrollController } from '../payroll/payroll.controller';
import { permissionMatches } from '../common/permissions/permission-catalog';
import { FinanceController } from './finance.controller';
import {
  receiptDecision,
  studentSummaryDecision,
  type FinanceActor,
} from './finance-authorization';
import { FinanceService } from './finance.service';

function templatePermissions(slug: string): string[] {
  const template = DEFAULT_ROLE_TEMPLATES.find((row) => row.slug === slug);
  if (!template) throw new Error(`missing template ${slug}`);
  if (template.permissionPatterns[0] === '*') return [SchoolPermission.FINANCE_READ, SchoolPermission.FINANCE_MANAGE];
  return expandPermissionPatterns(template.permissionPatterns);
}

function schoolUser(role: FinanceActor['role'], permissions: readonly string[], id = 'actor') {
  return {
    id,
    role,
    schoolId: 'sch_a',
    permissions,
    scope: 'school' as const,
  };
}

function guardFor(required: string[] | undefined) {
  const reflector = {
    getAllAndOverride: () => required,
  } as unknown as Reflector;
  return new PermissionsGuard(reflector);
}

function httpContext(user: object): ExecutionContext {
  return {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

function routePermissions(method: keyof FinanceController): string[] | undefined {
  return Reflect.getMetadata(PERMISSIONS_KEY, FinanceController.prototype[method]);
}

describe('finance route permissions', () => {
  const manageRoutes = [
    'seedDefaults',
    'createYear',
    'createSchedule',
    'assignGrade',
    'recordPayment',
    'approvePending',
    'cancelPending',
    'rejectPending',
    'reminders',
  ] as const;
  const readRoutes = [
    'listYears',
    'listFeeTypes',
    'listSchedules',
    'listPending',
    'analytics',
    'export',
  ] as const;
  const ownershipRoutes = [
    'studentSummary',
    'receipt',
    'parentOverview',
    'parentDue',
    'payRequest',
    'initializeChapa',
    'verifyChapa',
  ] as const;

  it('requires finance.manage on cashier, approval, and configuration mutations', () => {
    for (const method of manageRoutes) {
      expect(routePermissions(method)).toEqual([SchoolPermission.FINANCE_MANAGE]);
    }
  });

  it('requires finance.read on analytics, exports, and other finance reads', () => {
    for (const method of readRoutes) {
      expect(routePermissions(method)).toEqual([SchoolPermission.FINANCE_READ]);
    }
  });

  it('does not require a finance permission on parent, student, or provider-owned routes', () => {
    for (const method of ownershipRoutes) {
      expect(routePermissions(method)).toBeUndefined();
    }
    expect(Reflect.getMetadata(ROLES_KEY, FinanceController.prototype.payRequest)).toEqual([
      'parent',
    ]);
    expect(Reflect.getMetadata(ROLES_KEY, FinanceController.prototype.verifyChapa)).toEqual([
      'parent',
    ]);
    expect(Reflect.getMetadata(ROLES_KEY, FinanceController.prototype.initializeChapa)).toEqual([
      'parent',
    ]);
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, ChapaWebhookController.prototype.webhook),
    ).toBeUndefined();
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, ChapaWebhookController.prototype.callback),
    ).toBeUndefined();
  });

  it('rejects a registrar without finance permissions from creating or approving payments', () => {
    const registrar = schoolUser('staff', templatePermissions('registrar'), 'reg');
    expect(templatePermissions('registrar')).not.toContain(SchoolPermission.FINANCE_MANAGE);
    const guard = guardFor(routePermissions('recordPayment'));
    expect(() => guard.canActivate(httpContext(registrar))).toThrow(ForbiddenException);
    expect(() =>
      guardFor(routePermissions('approvePending')).canActivate(httpContext(registrar)),
    ).toThrow(ForbiddenException);
  });

  it('rejects an academic director without finance permissions from exports', () => {
    const director = schoolUser('staff', templatePermissions('academic_director'), 'dir');
    expect(templatePermissions('academic_director')).not.toContain(SchoolPermission.FINANCE_READ);
    expect(() =>
      guardFor(routePermissions('export')).canActivate(httpContext(director)),
    ).toThrow(ForbiddenException);
  });

  it('lets a finance officer with finance.read through read routes and blocks mutations', () => {
    const reader = schoolUser('staff', [SchoolPermission.FINANCE_READ], 'fin-read');
    expect(guardFor(routePermissions('export')).canActivate(httpContext(reader))).toBe(true);
    expect(guardFor(routePermissions('listPending')).canActivate(httpContext(reader))).toBe(true);
    expect(() =>
      guardFor(routePermissions('recordPayment')).canActivate(httpContext(reader)),
    ).toThrow(ForbiddenException);
    expect(() =>
      guardFor(routePermissions('approvePending')).canActivate(httpContext(reader)),
    ).toThrow(ForbiddenException);
    expect(() =>
      guardFor(routePermissions('rejectPending')).canActivate(httpContext(reader)),
    ).toThrow(ForbiddenException);
    expect(() =>
      guardFor(routePermissions('cancelPending')).canActivate(httpContext(reader)),
    ).toThrow(ForbiddenException);
  });

  it('lets a custom role with only finance.manage read summaries and exports', () => {
    const custom = schoolUser('staff', [SchoolPermission.FINANCE_MANAGE], 'custom');
    expect(guardFor(routePermissions('export')).canActivate(httpContext(custom))).toBe(true);
    expect(guardFor(routePermissions('analytics')).canActivate(httpContext(custom))).toBe(true);
    expect(
      studentSummaryDecision({
        actor: custom,
        student: { schoolId: 'sch_a', userId: 'stu_user' },
        parentLinked: false,
      }),
    ).toBe('allow');
    expect(() => guardFor(['payroll.view']).canActivate(httpContext(custom))).toThrow(
      ForbiddenException,
    );
    expect(() => guardFor(['students.read']).canActivate(httpContext(custom))).toThrow(
      ForbiddenException,
    );
    expect(() => guardFor(['leave.read']).canActivate(httpContext(custom))).toThrow(
      ForbiddenException,
    );
    expect(permissionMatches(['finance.manage'], 'finance.read')).toBe(true);
    expect(permissionMatches(['finance.read'], 'finance.manage')).toBe(false);
    expect(permissionMatches(['finance.*'], 'finance.read')).toBe(true);
    expect(permissionMatches(['finance.*'], 'finance.manage')).toBe(true);
    expect(permissionMatches(['leave.manage'], 'leave.read')).toBe(false);
    expect(permissionMatches(['payroll.approve'], 'payroll.view')).toBe(false);
  });

  it('lets a finance officer with finance.manage perform finance mutations', () => {
    const officer = schoolUser('staff', templatePermissions('finance_officer'), 'fin');
    expect(officer.permissions).toContain(SchoolPermission.FINANCE_MANAGE);
    for (const method of manageRoutes) {
      expect(guardFor(routePermissions(method)).canActivate(httpContext(officer))).toBe(true);
    }
  });

  it('leaves payroll approval on payroll.approve', () => {
    expect(Reflect.getMetadata(PERMISSIONS_KEY, PayrollController.prototype.approve)).toEqual([
      SchoolPermission.PAYROLL_APPROVE,
    ]);
    expect(Reflect.getMetadata(ROLES_KEY, PayrollController.prototype.approve)).toEqual([
      'admin',
      'staff',
    ]);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, PayrollController.prototype.approve)).not.toContain(
      SchoolPermission.FINANCE_MANAGE,
    );
  });
});

describe('student finance summary access', () => {
  const student = { schoolId: 'sch_a', userId: 'stu_user' };

  it('allows a finance officer with finance.read in the same school', () => {
    expect(
      studentSummaryDecision({
        actor: schoolUser('staff', [SchoolPermission.FINANCE_READ], 'fin'),
        student,
        parentLinked: false,
      }),
    ).toBe('allow');
  });

  it('forbids a staff user without finance.read', () => {
    expect(
      studentSummaryDecision({
        actor: schoolUser('staff', templatePermissions('registrar'), 'reg'),
        student,
        parentLinked: false,
      }),
    ).toBe('forbidden');
  });

  it('allows a parent only when linked, and a student only for their own profile', () => {
    const parent = schoolUser('parent', [], 'par');
    expect(
      studentSummaryDecision({ actor: parent, student, parentLinked: true }),
    ).toBe('allow');
    expect(
      studentSummaryDecision({ actor: parent, student, parentLinked: false }),
    ).toBe('not-found');
    expect(
      studentSummaryDecision({
        actor: schoolUser('student', [], 'stu_user'),
        student,
        parentLinked: false,
      }),
    ).toBe('allow');
    expect(
      studentSummaryDecision({
        actor: schoolUser('student', [], 'other'),
        student,
        parentLinked: false,
      }),
    ).toBe('not-found');
  });

  it('rejects another school', () => {
    expect(
      studentSummaryDecision({
        actor: schoolUser('staff', [SchoolPermission.FINANCE_READ]),
        student: { schoolId: 'sch_b', userId: 'stu_user' },
        parentLinked: true,
      }),
    ).toBe('not-found');
  });

  it('allows a teacher with finance.read in the same school and rejects one without it', () => {
    expect(
      studentSummaryDecision({
        actor: schoolUser('teacher', [SchoolPermission.FINANCE_READ], 'tch'),
        student,
        parentLinked: false,
      }),
    ).toBe('allow');
    expect(
      studentSummaryDecision({
        actor: schoolUser('teacher', [], 'tch'),
        student,
        parentLinked: false,
      }),
    ).toBe('forbidden');
    expect(
      studentSummaryDecision({
        actor: schoolUser('teacher', [SchoolPermission.FINANCE_READ], 'tch'),
        student: { schoolId: 'sch_b', userId: 'stu_user' },
        parentLinked: false,
      }),
    ).toBe('not-found');
    expect(Reflect.getMetadata(ROLES_KEY, FinanceController.prototype.studentSummary)).toEqual([
      'admin',
      'parent',
      'student',
      'teacher',
    ]);
  });
});

describe('payment receipt ownership', () => {
  const payment = { schoolId: 'sch_a', studentProfileId: 'sp_child' };

  it('allows a parent linked to the paying student', () => {
    expect(
      receiptDecision({
        actor: schoolUser('parent', [], 'par'),
        payment,
        parentLinked: true,
      }),
    ).toBe('allow');
  });

  it('hides another parent receipt and a cross-school payment', () => {
    expect(
      receiptDecision({
        actor: schoolUser('parent', [], 'other-par'),
        payment,
        parentLinked: false,
      }),
    ).toBe('not-found');
    expect(
      receiptDecision({
        actor: { ...schoolUser('parent', [], 'par'), schoolId: 'sch_b' },
        payment,
        parentLinked: true,
      }),
    ).toBe('not-found');
    expect(receiptDecision({
      actor: schoolUser('parent', [], 'par'),
      payment: null,
      parentLinked: false,
    })).toBe('not-found');
  });

  it('allows finance.read and rejects staff without it', () => {
    expect(
      receiptDecision({
        actor: schoolUser('admin', [SchoolPermission.FINANCE_READ], 'admin'),
        payment,
        parentLinked: false,
      }),
    ).toBe('allow');
    expect(
      receiptDecision({
        actor: schoolUser('staff', templatePermissions('registrar'), 'reg'),
        payment,
        parentLinked: false,
      }),
    ).toBe('forbidden');
  });
});

describe('FinanceService ownership checks', () => {
  function service(prisma: object) {
    return new FinanceService(
      prisma as never,
      { assertActive: async () => undefined } as never,
      {} as never,
    );
  }

  it('loads a same-school summary for a finance reader and rejects a registrar', async () => {
    const prisma = {
      studentProfile: {
        findFirst: jest.fn().mockResolvedValue({ schoolId: 'sch_a', userId: 'stu_user' }),
      },
      parentStudent: { findUnique: jest.fn() },
    };
    const api = service(prisma);
    await expect(
      api.assertParentCanViewStudent(
        'staff',
        'fin',
        'sch_a',
        'sp_child',
        [SchoolPermission.FINANCE_READ],
      ),
    ).resolves.toBeUndefined();
    await expect(
      api.assertParentCanViewStudent(
        'staff',
        'reg',
        'sch_a',
        'sp_child',
        templatePermissions('registrar'),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('returns a linked parent receipt and does not return another parent receipt', async () => {
    const row = {
      schoolId: 'sch_a',
      studentProfileId: 'sp_child',
      receiptNumber: 'C1-1',
      amountCents: 1000,
      method: 'CHAPA',
      paidAt: new Date(),
      reference: 'tx',
      studentProfile: {
        user: { firstName: 'Ada', lastName: 'Kid' },
        grade: { name: 'Grade 1' },
      },
      allocations: [{ amountCents: 1000 }],
    };
    const prisma = {
      payment: {
        findFirst: jest.fn().mockImplementation(({ where }: { where: { schoolId: string } }) =>
          where.schoolId === 'sch_a' ? row : null,
        ),
        findMany: jest.fn().mockResolvedValue([]),
      },
      parentStudent: {
        findUnique: jest.fn().mockImplementation(({ where }: { where: { parentId_studentId: { parentId: string } } }) =>
          where.parentId_studentId.parentId === 'par' ? { parentId: 'par' } : null,
        ),
      },
      studentProfile: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'sp_child',
          user: { firstName: 'Ada', lastName: 'Kid' },
          grade: { name: 'Grade 1' },
          section: null,
        }),
      },
      studentFee: { findMany: jest.fn().mockResolvedValue([]) },
      paymentFeeHold: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const api = service(prisma);
    const own = await api.getPaymentReceipt('sch_a', 'pay_1', schoolUser('parent', [], 'par'));
    expect(own.studentName).toBe('Ada Kid');
    expect(own.allocations).toEqual([{ amountCents: 1000 }]);

    await expect(
      api.getPaymentReceipt('sch_a', 'pay_1', schoolUser('parent', [], 'other-par')),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      api.getPaymentReceipt('sch_b', 'pay_1', {
        ...schoolUser('parent', [], 'par'),
        schoolId: 'sch_b',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.studentFee.findMany).toHaveBeenCalledTimes(1);
  });

  it('uses not-found when the payment does not exist', async () => {
    const prisma = {
      payment: { findFirst: jest.fn().mockResolvedValue(null) },
      parentStudent: { findUnique: jest.fn() },
    };
    const api = service(prisma);
    await expect(
      api.getPaymentReceipt('sch_a', 'missing', schoolUser('parent', [], 'par')),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.parentStudent.findUnique).not.toHaveBeenCalled();
  });
});
