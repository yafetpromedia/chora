import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  PaymentBranchAttribution,
  PaymentMethod,
  PaymentStatus,
  StudentFeeStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { ChapaService } from '../payments/chapa.service';
import { DEFAULT_FEE_TYPES } from './finance.constants';
import { AssignGradeFeesDto } from './dto/assign-grade-fees.dto';
import { CreateAcademicYearDto } from './dto/create-academic-year.dto';
import { CreateFeeScheduleDto } from './dto/create-fee-schedule.dto';
import { EmailService } from '../email/email.service';
import { AcademicPromotionService } from '../results/academic-promotion.service';
import { RecordPaymentDto } from './dto/record-payment.dto';
import {
  assertChapaVerification,
  CHAPA_CURRENCY,
  chapaCompletionBlock,
  completedChapaRetryMatches,
  providerReferenceConflict,
  staffMayApprovePayment,
  type ProviderVerification,
} from './chapa-completion';
import { availableCents, branchIdForNewFee, reminderAmountCents, unpaidCents } from './fee-balance';
import {
  buildInstallmentDrafts,
  installmentCreationBlockReason,
} from './installment-plan';
import {
  assertTargetsAvailable,
  lockInstallments,
  lockPayments,
  lockStudentFees,
  paymentAttributionData,
  planHoldsForAmount,
} from './payment-reservation';
import {
  receiptDecision,
  studentSummaryDecision,
  type FinanceActor,
} from './finance-authorization';
import { allocateReceiptNumber } from './receipt-number';

export function computeAmountDue(
  totalCents: number,
  discountPercent: number,
  discountCents: number,
): number {
  const afterPercent = Math.round(totalCents * (1 - discountPercent / 100));
  return Math.max(0, afterPercent - discountCents);
}

export function formatEtb(cents: number): string {
  return (cents / 100).toLocaleString('en-ET', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

@Injectable()
export class FinanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptionsService: SubscriptionsService,
    private readonly chapaService: ChapaService,
    @Optional() private readonly email?: EmailService,
    @Optional() private readonly promotion?: AcademicPromotionService,
  ) {}

  async seedDemoFinance(schoolId: string) {
    const year = await this.ensureCurrentYear(schoolId);
    await this.ensureDefaultFeeTypes(schoolId);

    const tuition = await this.prisma.feeType.findFirst({
      where: { schoolId, code: 'TUITION' },
    });
    const transport = await this.prisma.feeType.findFirst({
      where: { schoolId, code: 'TRANSPORT' },
    });
    if (!tuition || !transport) return;

    const grade1 = await this.prisma.grade.findFirst({
      where: { schoolId, name: 'Grade 1' },
    });

    if (grade1) {
      const existing = await this.prisma.feeSchedule.count({
        where: { schoolId, academicYearId: year.id, gradeId: grade1.id },
      });
      if (existing === 0) {
        await this.createSchedule(schoolId, {
          feeTypeId: tuition.id,
          academicYearId: year.id,
          gradeId: grade1.id,
          amountCents: 300_000,
          frequency: 'MONTHLY',
          installmentCount: 1,
          description: 'Grade 1 monthly tuition',
        });
        await this.createSchedule(schoolId, {
          feeTypeId: transport.id,
          academicYearId: year.id,
          gradeId: grade1.id,
          amountCents: 50_000,
          frequency: 'MONTHLY',
          installmentCount: 1,
        });

        const tuitionSchedule = await this.prisma.feeSchedule.findFirst({
          where: {
            schoolId,
            gradeId: grade1.id,
            feeTypeId: tuition.id,
          },
          include: { feeType: true },
        });
        if (tuitionSchedule) {
          const due = new Date();
          due.setMonth(due.getMonth() + 1);
          await this.assignGradeFees(schoolId, {
            feeScheduleId: tuitionSchedule.id,
            gradeId: grade1.id,
            dueDate: due.toISOString().slice(0, 10),
          });
        }
      }
    }
  }

  async ensureCurrentYear(schoolId: string) {
    let year = await this.prisma.academicYear.findFirst({
      where: { schoolId, isCurrent: true },
    });
    if (!year) {
      const now = new Date();
      const start = new Date(now.getFullYear(), 8, 1);
      const end = new Date(now.getFullYear() + 1, 6, 30);
      year = await this.prisma.academicYear.create({
        data: {
          schoolId,
          name: `${now.getFullYear()}/${now.getFullYear() + 1}`,
          startDate: start,
          endDate: end,
          isCurrent: true,
        },
      });
    }
    return year;
  }

  async ensureDefaultFeeTypes(schoolId: string) {
    for (const ft of DEFAULT_FEE_TYPES) {
      await this.prisma.feeType.upsert({
        where: { schoolId_code: { schoolId, code: ft.code } },
        create: { schoolId, code: ft.code, name: ft.name },
        update: { name: ft.name, isActive: true },
      });
    }
    return this.prisma.feeType.findMany({
      where: { schoolId, isActive: true },
      orderBy: { name: 'asc' },
    });
  }

  listYears(schoolId: string) {
    return this.prisma.academicYear.findMany({
      where: { schoolId },
      orderBy: { startDate: 'desc' },
    });
  }

  async createYear(schoolId: string, dto: CreateAcademicYearDto) {
    if (dto.isCurrent) {
      await this.prisma.academicYear.updateMany({
        where: { schoolId },
        data: { isCurrent: false },
      });
    }
    return this.prisma.academicYear.create({
      data: {
        schoolId,
        name: dto.name.trim(),
        startDate: new Date(dto.startDate),
        endDate: new Date(dto.endDate),
        calendarSystem: dto.calendarSystem ?? 'ETHIOPIAN',
        isCurrent: dto.isCurrent ?? false,
      },
    });
  }

  listFeeTypes(schoolId: string) {
    return this.prisma.feeType.findMany({
      where: { schoolId },
      orderBy: { name: 'asc' },
    });
  }

  listSchedules(schoolId: string, academicYearId?: string) {
    return this.prisma.feeSchedule.findMany({
      where: {
        schoolId,
        ...(academicYearId ? { academicYearId } : {}),
      },
      include: {
        feeType: true,
        academicYear: true,
        grade: { select: { id: true, name: true, sortOrder: true } },
      },
      orderBy: [{ grade: { sortOrder: 'asc' } }, { feeType: { name: 'asc' } }],
    });
  }

  private async resolveGradesInRange(
    schoolId: string,
    fromId?: string,
    toId?: string,
  ) {
    const grades = await this.prisma.grade.findMany({
      where: { schoolId },
      orderBy: { sortOrder: 'asc' },
      select: { id: true, name: true, sortOrder: true },
    });
    if (grades.length === 0) {
      throw new BadRequestException('No grades configured for this school');
    }
    if (!fromId && !toId) {
      return grades;
    }
    const from = grades.find((g) => g.id === (fromId ?? toId));
    const to = grades.find((g) => g.id === (toId ?? fromId));
    if (!from || !to) {
      throw new BadRequestException('Invalid grade range');
    }
    const min = Math.min(from.sortOrder, to.sortOrder);
    const max = Math.max(from.sortOrder, to.sortOrder);
    return grades.filter((g) => g.sortOrder >= min && g.sortOrder <= max);
  }

  private scheduleCreateData(
    schoolId: string,
    dto: CreateFeeScheduleDto,
    gradeId: string | null,
  ) {
    return {
      schoolId,
      feeTypeId: dto.feeTypeId,
      academicYearId: dto.academicYearId,
      gradeId,
      sectionId: dto.sectionId ?? null,
      amountCents: dto.amountCents,
      frequency: dto.frequency ?? 'ONE_TIME',
      installmentCount: dto.installmentCount ?? 1,
      description: dto.description?.trim() ?? null,
    };
  }

  async createSchedule(schoolId: string, dto: CreateFeeScheduleDto) {
    const include = { feeType: true, grade: true } as const;

    if (dto.gradeFromId || dto.gradeToId) {
      const grades = await this.resolveGradesInRange(
        schoolId,
        dto.gradeFromId,
        dto.gradeToId,
      );
      const schedules = [];
      for (const grade of grades) {
        const row = await this.prisma.feeSchedule.create({
          data: this.scheduleCreateData(schoolId, dto, grade.id),
          include,
        });
        schedules.push(row);
      }
      return { created: schedules.length, schedules };
    }

    const row = await this.prisma.feeSchedule.create({
      data: this.scheduleCreateData(schoolId, dto, dto.gradeId ?? null),
      include,
    });
    return { created: 1, schedules: [row] };
  }

  async assignGradeFees(schoolId: string, dto: AssignGradeFeesDto) {
    await this.subscriptionsService.assertActive(schoolId);

    const schedule = await this.prisma.feeSchedule.findFirst({
      where: { id: dto.feeScheduleId, schoolId },
      include: { feeType: true },
    });
    if (!schedule) {
      throw new NotFoundException('Fee schedule not found');
    }

    let gradeIds: string[];
    if (dto.gradeFromId || dto.gradeToId) {
      const grades = await this.resolveGradesInRange(
        schoolId,
        dto.gradeFromId,
        dto.gradeToId,
      );
      gradeIds = grades.map((g) => g.id);
    } else if (dto.gradeId) {
      gradeIds = [dto.gradeId];
    } else {
      throw new BadRequestException('Select a grade or grade range');
    }

    const students = await this.prisma.studentProfile.findMany({
      where: {
        schoolId,
        gradeId: { in: gradeIds },
        ...(dto.sectionId ? { sectionId: dto.sectionId } : {}),
      },
    });

    const dueDate = new Date(dto.dueDate);
    let created = 0;

    for (const student of students) {
      const exists = await this.prisma.studentFee.findFirst({
        where: {
          studentProfileId: student.id,
          feeScheduleId: schedule.id,
        },
      });
      if (exists) continue;

      await this.createStudentFeeFromSchedule(
        schoolId,
        student.id,
        schedule,
        dueDate,
      );
      created += 1;
    }

    return {
      assigned: created,
      students: students.length,
      grades: gradeIds.length,
    };
  }

  private async createStudentFeeFromSchedule(
    schoolId: string,
    studentProfileId: string,
    schedule: {
      id: string;
      feeTypeId: string;
      academicYearId: string;
      amountCents: number;
      installmentCount: number;
      feeType: { name: string };
    },
    dueDate: Date,
    discountPercent = 0,
    discountCents = 0,
    isScholarship = false,
  ) {
    const amountDueCents = computeAmountDue(
      schedule.amountCents,
      discountPercent,
      discountCents,
    );
    const status = isScholarship
      ? StudentFeeStatus.SCHOLARSHIP
      : StudentFeeStatus.PENDING;

    const drafts = buildInstallmentDrafts(
      amountDueCents,
      schedule.installmentCount,
      dueDate,
    );

    return this.prisma.$transaction(async (tx) => {
      const [currentEnrollment, branches] = await Promise.all([
        tx.studentEnrollment.findFirst({
          where: { studentProfileId, schoolId, isCurrent: true },
          select: { schoolId: true, isCurrent: true },
        }),
        tx.branch.findMany({
          where: { schoolId },
          select: { id: true, schoolId: true, isDefault: true },
        }),
      ]);
      const branchId = branchIdForNewFee({
        schoolId,
        currentEnrollment,
        branches,
      });
      const fee = await tx.studentFee.create({
        data: {
          schoolId,
          studentProfileId,
          feeTypeId: schedule.feeTypeId,
          academicYearId: schedule.academicYearId,
          feeScheduleId: schedule.id,
          label: schedule.feeType.name,
          totalAmountCents: schedule.amountCents,
          discountPercent,
          discountCents,
          amountDueCents,
          dueDate,
          status,
          isScholarship,
          branchId,
        },
      });
      if (drafts.length > 0) {
        const [feeLevelHolds, feeLevelAllocations] = await Promise.all([
          tx.paymentFeeHold.count({
            where: { studentFeeId: fee.id, installmentId: null },
          }),
          tx.paymentAllocation.count({
            where: {
              studentFeeId: fee.id,
              installmentId: null,
              payment: { status: PaymentStatus.COMPLETED },
            },
          }),
        ]);
        const block = installmentCreationBlockReason({
          feeLevelHoldCount: feeLevelHolds,
          completedFeeLevelAllocationCount: feeLevelAllocations,
        });
        if (block) throw new BadRequestException(block);
        await tx.feeInstallment.createMany({
          data: drafts.map((draft) => ({
            studentFeeId: fee.id,
            number: draft.number,
            amountCents: draft.amountCents,
            dueDate: draft.dueDate,
            status,
          })),
        });
      }
      return fee;
    });
  }

  async recalcFeeStatus(studentFeeId: string) {
    const fee = await this.prisma.studentFee.findUnique({
      where: { id: studentFeeId },
      include: { installments: true },
    });
    if (!fee) return;

    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);

    let status: StudentFeeStatus;
    if (fee.isScholarship && fee.paidAmountCents === 0) {
      status = StudentFeeStatus.SCHOLARSHIP;
    } else if (fee.paidAmountCents >= fee.amountDueCents) {
      status = StudentFeeStatus.PAID;
    } else if (fee.paidAmountCents > 0) {
      status = StudentFeeStatus.PARTIAL;
    } else if (fee.dueDate < today) {
      status = StudentFeeStatus.OVERDUE;
    } else {
      status = StudentFeeStatus.PENDING;
    }

    await this.prisma.studentFee.update({
      where: { id: studentFeeId },
      data: { status },
    });

    for (const inst of fee.installments) {
      let instStatus: StudentFeeStatus;
      if (inst.paidAmountCents >= inst.amountCents) {
        instStatus = StudentFeeStatus.PAID;
      } else if (inst.paidAmountCents > 0) {
        instStatus = StudentFeeStatus.PARTIAL;
      } else if (inst.dueDate < today) {
        instStatus = StudentFeeStatus.OVERDUE;
      } else {
        instStatus = StudentFeeStatus.PENDING;
      }
      await this.prisma.feeInstallment.update({
        where: { id: inst.id },
        data: { status: instStatus },
      });
    }
  }

  async getStudentFinanceSummary(schoolId: string, studentProfileId: string) {
    const profile = await this.prisma.studentProfile.findFirst({
      where: { id: studentProfileId, schoolId },
      include: {
        user: { select: { firstName: true, lastName: true } },
        grade: { select: { name: true } },
        section: { select: { name: true } },
      },
    });
    if (!profile) {
      throw new NotFoundException('Student not found');
    }

    const fees = await this.prisma.studentFee.findMany({
      where: { schoolId, studentProfileId },
      include: {
        feeType: true,
        installments: { orderBy: { number: 'asc' } },
      },
      orderBy: { dueDate: 'desc' },
    });

    const payments = await this.prisma.payment.findMany({
      where: { schoolId, studentProfileId, status: PaymentStatus.COMPLETED },
      orderBy: { paidAt: 'desc' },
      take: 20,
    });
    const holds = await this.prisma.paymentFeeHold.findMany({
      where: { schoolId, studentProfileId },
      select: { studentFeeId: true, amountCents: true },
    });
    const reservedByFee = new Map<string, number>();
    for (const hold of holds) {
      reservedByFee.set(
        hold.studentFeeId,
        (reservedByFee.get(hold.studentFeeId) ?? 0) + hold.amountCents,
      );
    }

    const totalDue = fees.reduce((s, f) => s + f.amountDueCents, 0);
    const totalPaid = fees.reduce((s, f) => s + f.paidAmountCents, 0);
    const outstanding = totalDue - totalPaid;
    const reservedCents = holds.reduce((sum, hold) => sum + hold.amountCents, 0);

    return {
      student: {
        profileId: profile.id,
        name: `${profile.user.firstName} ${profile.user.lastName}`,
        grade: profile.grade.name,
        section: profile.section?.name ?? null,
      },
      totalDueCents: totalDue,
      totalPaidCents: totalPaid,
      outstandingCents: outstanding,
      reservedCents,
      availableCents: outstanding - reservedCents,
      fees: fees.map((f) => ({
        id: f.id,
        label: f.label,
        feeType: f.feeType.name,
        totalAmountCents: f.totalAmountCents,
        amountDueCents: f.amountDueCents,
        paidAmountCents: f.paidAmountCents,
        reservedCents: reservedByFee.get(f.id) ?? 0,
        balanceCents: unpaidCents(f.amountDueCents, f.paidAmountCents),
        availableCents: availableCents(
          f.amountDueCents,
          f.paidAmountCents,
          reservedByFee.get(f.id) ?? 0,
        ),
        dueDate: f.dueDate,
        status: f.status,
        discountPercent: f.discountPercent,
        discountCents: f.discountCents,
        isScholarship: f.isScholarship,
        installments: f.installments,
      })),
      payments: payments.map((p) => ({
        id: p.id,
        receiptNumber: p.receiptNumber,
        amountCents: p.amountCents,
        method: p.method,
        paidAt: p.paidAt,
        reference: p.reference,
      })),
    };
  }

  async recordPayment(
    schoolId: string,
    dto: RecordPaymentDto,
    recordedBy: string,
  ) {
    await this.subscriptionsService.assertActive(schoolId);

    const allocSum = dto.allocations.reduce((s, a) => s + a.amountCents, 0);
    if (allocSum !== dto.amountCents) {
      throw new BadRequestException(
        'Allocation total must match payment amount',
      );
    }

    const touchedFeeIds = new Set<string>();

    const payment = await this.prisma.$transaction(async (tx) => {
      const receiptNumber = await allocateReceiptNumber(tx);
      const targets: Array<{
        studentFeeId: string;
        installmentId: string | null;
        amountCents: number;
        branchId: string | null;
      }> = [];
      for (const alloc of dto.allocations) {
        let studentFeeId = alloc.studentFeeId ?? null;
        const installmentId = alloc.installmentId ?? null;
        if (!studentFeeId && !installmentId) {
          throw new BadRequestException(
            'Each allocation needs a fee or installment',
          );
        }
        if (installmentId) {
          const inst = await tx.feeInstallment.findUnique({
            where: { id: installmentId },
          });
          if (!inst) throw new BadRequestException('Installment not found');
          if (studentFeeId && studentFeeId !== inst.studentFeeId) {
            throw new BadRequestException('Installment does not belong to the fee');
          }
          studentFeeId = inst.studentFeeId;
        }
        targets.push({
          studentFeeId: studentFeeId!,
          installmentId,
          amountCents: alloc.amountCents,
          branchId: null,
        });
      }
      await lockStudentFees(
        tx,
        targets.map((target) => target.studentFeeId),
      );
      await lockInstallments(
        tx,
        targets.flatMap((target) =>
          target.installmentId ? [target.installmentId] : [],
        ),
      );
      await assertTargetsAvailable(
        tx,
        schoolId,
        dto.studentProfileId,
        targets,
      );
      const fees = await tx.studentFee.findMany({
        where: { id: { in: targets.map((target) => target.studentFeeId) } },
        select: { id: true, branchId: true },
      });
      const branchByFee = new Map(fees.map((fee) => [fee.id, fee.branchId]));
      const drafts = targets.map((target) => ({
        ...target,
        branchId: branchByFee.get(target.studentFeeId) ?? null,
      }));
      const attribution = paymentAttributionData(drafts);
      const p = await tx.payment.create({
        data: {
          schoolId,
          studentProfileId: dto.studentProfileId,
          receiptNumber,
          amountCents: dto.amountCents,
          method: dto.method,
          status: PaymentStatus.COMPLETED,
          reference: dto.reference?.trim() ?? null,
          notes: dto.notes?.trim() ?? null,
          recordedBy,
          paidAt: dto.paidAt ? new Date(dto.paidAt) : new Date(),
          branchAttribution: attribution.branchAttribution,
          branchId: attribution.branchId,
        },
      });

      for (const target of drafts) {
        await tx.paymentAllocation.create({
          data: {
            paymentId: p.id,
            studentFeeId: target.studentFeeId,
            installmentId: target.installmentId,
            amountCents: target.amountCents,
          },
        });
        if (target.installmentId) {
          await tx.feeInstallment.update({
            where: { id: target.installmentId },
            data: { paidAmountCents: { increment: target.amountCents } },
          });
        }
        await tx.studentFee.update({
          where: { id: target.studentFeeId },
          data: { paidAmountCents: { increment: target.amountCents } },
        });
        touchedFeeIds.add(target.studentFeeId);
      }

      return p;
    });

    for (const feeId of touchedFeeIds) {
      await this.recalcFeeStatus(feeId);
      await this.promotion?.confirmRegistrationFromFee(feeId);
    }

    return this.getPaymentReceipt(schoolId, payment.id);
  }

  async getPaymentReceipt(
    schoolId: string,
    paymentId: string,
    viewer?: FinanceActor,
  ) {
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, schoolId },
      include: {
        studentProfile: {
          include: {
            user: { select: { firstName: true, lastName: true } },
            grade: { select: { name: true } },
          },
        },
        allocations: {
          include: {
            studentFee: { include: { feeType: true } },
            installment: true,
          },
        },
      },
    });
    if (!payment) {
      throw new NotFoundException('Payment not found');
    }
    if (viewer) {
      const parentLinked =
        viewer.role === 'parent'
          ? !!(await this.prisma.parentStudent.findUnique({
              where: {
                parentId_studentId: {
                  parentId: viewer.id,
                  studentId: payment.studentProfileId,
                },
              },
            }))
          : false;
      const decision = receiptDecision({
        actor: viewer,
        payment: {
          schoolId: payment.schoolId,
          studentProfileId: payment.studentProfileId,
        },
        parentLinked,
      });
      if (decision === 'forbidden') {
        throw new ForbiddenException('Insufficient permissions');
      }
      if (decision !== 'allow') {
        throw new NotFoundException('Payment not found');
      }
    }

    const summary = await this.getStudentFinanceSummary(
      schoolId,
      payment.studentProfileId,
    );

    return {
      receiptNumber: payment.receiptNumber,
      studentName: `${payment.studentProfile.user.firstName} ${payment.studentProfile.user.lastName}`,
      grade: payment.studentProfile.grade.name,
      amountCents: payment.amountCents,
      method: payment.method,
      paidAt: payment.paidAt,
      reference: payment.reference,
      balanceRemainingCents: summary.outstandingCents,
      allocations: payment.allocations,
    };
  }

  async getAnalytics(schoolId: string, month?: string) {
    const now = month ? new Date(`${month}-01`) : new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);

    const trendStart = new Date(now.getFullYear(), now.getMonth() - 5, 1);
    const monthKeys: string[] = [];
    for (let i = 5; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      monthKeys.push(
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
      );
    }

    const [fees, paymentsInMonth, allPayments, trendPayments, attributedPayments, reserved] =
      await Promise.all([
        this.prisma.studentFee.findMany({
          where: { schoolId },
          select: {
            amountDueCents: true,
            paidAmountCents: true,
            status: true,
            studentProfileId: true,
            feeType: { select: { name: true } },
          },
        }),
        this.prisma.payment.aggregate({
          where: {
            schoolId,
            status: PaymentStatus.COMPLETED,
            paidAt: { gte: start, lte: end },
          },
          _sum: { amountCents: true },
        }),
        this.prisma.payment.findMany({
          where: { schoolId, status: PaymentStatus.COMPLETED },
          select: { studentProfileId: true },
        }),
        this.prisma.payment.findMany({
          where: {
            schoolId,
            status: PaymentStatus.COMPLETED,
            paidAt: { gte: trendStart, lte: end },
          },
          select: { amountCents: true, paidAt: true },
        }),
        this.prisma.payment.findMany({
          where: { schoolId, status: PaymentStatus.COMPLETED },
          select: {
            amountCents: true,
            branchAttribution: true,
            branchId: true,
          },
        }),
        this.prisma.paymentFeeHold.aggregate({
          where: { schoolId },
          _sum: { amountCents: true },
        }),
      ]);

    const expectedRevenue = fees.reduce((s, f) => s + f.amountDueCents, 0);
    const collected = fees.reduce((s, f) => s + f.paidAmountCents, 0);
    const outstanding = expectedRevenue - collected;

    const studentsWithFees = new Set(fees.map((f) => f.studentProfileId));
    const overdueCount = fees.filter(
      (f) => f.status === StudentFeeStatus.OVERDUE,
    ).length;

    const paidProfiles = new Set(allPayments.map((p) => p.studentProfileId));

    const collectedByMonth = new Map(monthKeys.map((key) => [key, 0]));
    for (const payment of trendPayments) {
      const key = `${payment.paidAt.getFullYear()}-${String(payment.paidAt.getMonth() + 1).padStart(2, '0')}`;
      if (collectedByMonth.has(key)) {
        collectedByMonth.set(
          key,
          (collectedByMonth.get(key) ?? 0) + payment.amountCents,
        );
      }
    }

    const typeTotals = new Map<
      string,
      { dueCents: number; collectedCents: number }
    >();
    const statusTotals = new Map<
      string,
      { count: number; balanceCents: number }
    >();
    for (const fee of fees) {
      const typeName = fee.feeType.name;
      const typeRow = typeTotals.get(typeName) ?? {
        dueCents: 0,
        collectedCents: 0,
      };
      typeRow.dueCents += fee.amountDueCents;
      typeRow.collectedCents += fee.paidAmountCents;
      typeTotals.set(typeName, typeRow);

      const statusRow = statusTotals.get(fee.status) ?? {
        count: 0,
        balanceCents: 0,
      };
      statusRow.count += 1;
      statusRow.balanceCents += Math.max(
        0,
        fee.amountDueCents - fee.paidAmountCents,
      );
      statusTotals.set(fee.status, statusRow);
    }

    const unattributedCollectedCents = attributedPayments
      .filter((payment) => payment.branchAttribution === PaymentBranchAttribution.UNATTRIBUTED)
      .reduce((sum, payment) => sum + payment.amountCents, 0);
    const branchBuckets = new Map<string, number>();
    for (const payment of attributedPayments) {
      if (
        payment.branchAttribution === PaymentBranchAttribution.BRANCH &&
        payment.branchId
      ) {
        branchBuckets.set(
          payment.branchId,
          (branchBuckets.get(payment.branchId) ?? 0) + payment.amountCents,
        );
      }
    }
    const branchCollectedCents = [...branchBuckets.values()].reduce(
      (sum, cents) => sum + cents,
      0,
    );
    const schoolCollectedCents = unattributedCollectedCents + branchCollectedCents;
    const reservedCents = reserved._sum.amountCents ?? 0;

    return {
      month: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}`,
      expectedRevenueCents: expectedRevenue,
      collectedCents: collected,
      outstandingCents: outstanding,
      reservedCents,
      availableCents: outstanding - reservedCents,
      unattributedCollectedCents,
      branchCollectedCents,
      schoolCollectedCents,
      branchCollections: [...branchBuckets.entries()].map(([branchId, collectedCents]) => ({
        branchId,
        collectedCents,
      })),
      collectedThisMonthCents: paymentsInMonth._sum.amountCents ?? 0,
      paidStudents: paidProfiles.size,
      unpaidStudents: Math.max(0, studentsWithFees.size - paidProfiles.size),
      overdueFeesCount: overdueCount,
      monthlyCollections: monthKeys.map((monthKey) => ({
        month: monthKey,
        collectedCents: collectedByMonth.get(monthKey) ?? 0,
      })),
      byFeeType: [...typeTotals.entries()]
        .map(([name, totals]) => ({ name, ...totals }))
        .sort((a, b) => b.dueCents - a.dueCents)
        .slice(0, 6),
      byStatus: [...statusTotals.entries()].map(([status, totals]) => ({
        status,
        ...totals,
      })),
    };
  }

  async exportCsv(schoolId: string, from: string, to: string) {
    const fees = await this.prisma.studentFee.findMany({
      where: {
        schoolId,
        dueDate: {
          gte: new Date(from),
          lte: new Date(to),
        },
      },
      include: {
        studentProfile: {
          include: {
            user: { select: { firstName: true, lastName: true } },
            grade: { select: { name: true } },
          },
        },
        feeType: true,
      },
      orderBy: { dueDate: 'asc' },
    });

    const holds = await this.prisma.paymentFeeHold.findMany({
      where: { schoolId, studentFeeId: { in: fees.map((fee) => fee.id) } },
      select: { studentFeeId: true, amountCents: true },
    });
    const reservedByFee = new Map<string, number>();
    for (const hold of holds) {
      reservedByFee.set(
        hold.studentFeeId,
        (reservedByFee.get(hold.studentFeeId) ?? 0) + hold.amountCents,
      );
    }
    const header =
      'Student,Grade,Fee,Amount Due (ETB),Paid (ETB),Reserved (ETB),Available (ETB),Branch,Due Date,Status\n';
    const rows = fees
      .map((f) => {
        const name = `${f.studentProfile.user.firstName} ${f.studentProfile.user.lastName}`;
        const unpaid = unpaidCents(f.amountDueCents, f.paidAmountCents);
        const reservedCents = reservedByFee.get(f.id) ?? 0;
        const available = availableCents(
          f.amountDueCents,
          f.paidAmountCents,
          reservedCents,
        );
        const branch = f.branchId ?? 'UNATTRIBUTED';
        return `"${name}",${f.studentProfile.grade.name},${f.feeType.name},${f.amountDueCents / 100},${f.paidAmountCents / 100},${reservedCents / 100},${available / 100},${branch},${f.dueDate.toISOString().slice(0, 10)},${f.status}`;
      })
      .join('\n');
    return header + rows;
  }

  async sendReminders(schoolId: string, daysBeforeDue = 3) {
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const target = new Date(today);
    target.setDate(target.getDate() + daysBeforeDue);

    const fees = await this.prisma.studentFee.findMany({
      where: {
        schoolId,
        dueDate: target,
        status: {
          in: [
            StudentFeeStatus.PENDING,
            StudentFeeStatus.PARTIAL,
            StudentFeeStatus.OVERDUE,
          ],
        },
      },
      include: {
        studentProfile: {
          include: {
            user: { select: { firstName: true, lastName: true } },
            parents: { select: { parentId: true } },
          },
        },
        feeType: true,
      },
    });

    const holds = await this.prisma.paymentFeeHold.findMany({
      where: { schoolId, studentFeeId: { in: fees.map((fee) => fee.id) } },
      select: { studentFeeId: true, amountCents: true },
    });
    const reservedByFee = new Map<string, number>();
    for (const hold of holds) {
      reservedByFee.set(
        hold.studentFeeId,
        (reservedByFee.get(hold.studentFeeId) ?? 0) + hold.amountCents,
      );
    }

    let sent = 0;
    for (const fee of fees) {
      const available = reminderAmountCents(
        fee.amountDueCents,
        fee.paidAmountCents,
        reservedByFee.get(fee.id) ?? 0,
      );
      if (available == null) continue;
      const parentIds = [
        ...new Set(fee.studentProfile.parents.map((p) => p.parentId)),
      ];
      if (parentIds.length === 0) continue;

      const title = `Fee reminder: ${fee.feeType.name}`;
      const body = `Tuition/fee for ${fee.studentProfile.user.firstName} is due in ${daysBeforeDue} days.\n\nAmount still available to pay: ${formatEtb(available)} ETB`;

      await this.prisma.parentNotification.createMany({
        data: parentIds.map((parentId) => ({
          schoolId,
          parentId,
          studentProfileId: fee.studentProfileId,
          title,
          body,
        })),
      });
      sent += parentIds.length;
    }

    return { remindersSent: sent, feesDue: fees.length };
  }

  async parentOverview(parentId: string, schoolId: string) {
    const links = await this.prisma.parentStudent.findMany({
      where: { parentId },
      include: {
        student: {
          include: {
            user: { select: { firstName: true, lastName: true } },
            grade: { select: { name: true } },
          },
        },
      },
    });

    const children = await Promise.all(
      links
        .filter((l) => l.student.schoolId === schoolId)
        .map(async (l) => {
          const summary = await this.getStudentFinanceSummary(
            schoolId,
            l.student.id,
          );
          return {
            profileId: l.student.id,
            name: summary.student.name,
            grade: summary.student.grade,
            outstandingCents: summary.outstandingCents,
            reservedCents: summary.reservedCents,
            availableCents: summary.availableCents,
            totalPaidCents: summary.totalPaidCents,
          };
        }),
    );

    const totalDue = children.reduce((s, c) => s + c.outstandingCents, 0);

    return { totalDueCents: totalDue, children };
  }

  async parentFeesDue(
    parentId: string,
    schoolId: string,
    studentProfileId: string,
  ) {
    await this.assertParentAccess(parentId, studentProfileId);
    const [summary, school, pendingPayments] = await Promise.all([
      this.getStudentFinanceSummary(schoolId, studentProfileId),
      this.prisma.school.findUnique({
        where: { id: schoolId },
        select: {
          bankName: true,
          bankAccountHolder: true,
          bankAccountNumber: true,
          telebirrNumber: true,
          telebirrAccountName: true,
          paymentInstructions: true,
        },
      }),
      this.prisma.payment.findMany({
        where: {
          schoolId,
          studentProfileId,
          status: PaymentStatus.PENDING,
        },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          receiptNumber: true,
          amountCents: true,
          method: true,
          reference: true,
          createdAt: true,
        },
      }),
    ]);

    const dueItems = summary.fees
      .filter((f) => f.balanceCents > 0)
      .map((f) => ({
        id: f.id,
        label: f.label,
        amountCents: f.balanceCents,
        dueDate: f.dueDate,
        status: f.status,
      }));

    const hasBank =
      !!school?.bankName?.trim() && !!school?.bankAccountNumber?.trim();
    const hasTelebirr = !!school?.telebirrNumber?.trim();
    const chapaEnabled = this.chapaService.isLiveEnabled();
    const methods = [
      ...(hasTelebirr ? (['TELEBIRR'] as const) : []),
      ...(hasBank ? (['BANK_TRANSFER'] as const) : []),
      ...(chapaEnabled ? (['CHAPA'] as const) : []),
    ];

    const note =
      school?.paymentInstructions?.trim() ||
      (hasTelebirr
        ? 'Send the fee with Telebirr (or bank transfer), then submit the transaction ID and a screenshot. Finance verifies and issues a receipt.'
        : 'Transfer to the school account below, then submit your reference number and payment screenshot. Finance will verify and issue a receipt.');

    return {
      student: summary.student,
      items: dueItems,
      totalDueCents: dueItems.reduce((s, i) => s + i.amountCents, 0),
      reservedCents: summary.reservedCents,
      availableCents: summary.availableCents,
      pendingSubmissions: pendingPayments,
      paymentInstructions: {
        methods,
        note,
        steps: [
          'Choose Telebirr or CBE / bank transfer.',
          'Send the fee, then open the Successful / Thank you receipt.',
          'Copy the Transaction Number (Telebirr, e.g. DHR97D11WZ) or Transaction ID (CBE, e.g. FT26239YHGVN).',
          'Upload a screenshot of that receipt and submit.',
          'Finance matches the screenshot, then issues the school receipt.',
        ],
        bank: hasBank
          ? {
              bankName: school!.bankName!,
              accountHolder: school!.bankAccountHolder ?? school!.bankName!,
              accountNumber: school!.bankAccountNumber!,
            }
          : null,
        telebirr: hasTelebirr
          ? {
              number: school!.telebirrNumber!,
              accountName:
                school!.telebirrAccountName?.trim() ||
                school!.bankAccountHolder?.trim() ||
                'School Telebirr',
            }
          : null,
      },
    };
  }

  async initializeChapaPayment(
    parentId: string,
    schoolId: string,
    studentProfileId: string,
    amountCents: number,
  ) {
    if (!this.chapaService.isLiveEnabled()) {
      throw new BadRequestException('Chapa online payments are not enabled');
    }

    await this.assertParentAccess(parentId, studentProfileId);
    await this.subscriptionsService.assertActive(schoolId);

    const [parent, school, summary] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: parentId },
        select: {
          email: true,
          firstName: true,
          lastName: true,
          phone: true,
        },
      }),
      this.prisma.school.findUnique({
        where: { id: schoolId },
        select: { name: true },
      }),
      this.getStudentFinanceSummary(schoolId, studentProfileId),
    ]);

    if (!parent) {
      throw new NotFoundException('Parent account not found');
    }
    if (amountCents > summary.availableCents) {
      throw new BadRequestException(
        `Amount cannot exceed available balance (${formatEtb(summary.availableCents)})`,
      );
    }

    const payment = await this.prisma.$transaction(async (tx) => {
      const receiptNumber = await allocateReceiptNumber(tx);
      const txRef = `C1-${receiptNumber}`;
      const drafts = await planHoldsForAmount(
        tx,
        schoolId,
        studentProfileId,
        amountCents,
      );
      const attribution = paymentAttributionData(drafts);
      const created = await tx.payment.create({
        data: {
          schoolId,
          studentProfileId,
          receiptNumber,
          amountCents,
          method: PaymentMethod.CHAPA,
          status: PaymentStatus.PENDING,
          reference: txRef,
          submittedBy: parentId,
          notes: 'Chapa online payment — awaiting confirmation',
          branchAttribution: attribution.branchAttribution,
          branchId: attribution.branchId,
        },
      });
      await lockPayments(tx, [created.id]);
      await tx.paymentFeeHold.createMany({
        data: drafts.map((draft) => ({
          paymentId: created.id,
          schoolId,
          studentProfileId,
          studentFeeId: draft.studentFeeId,
          installmentId: draft.installmentId,
          amountCents: draft.amountCents,
        })),
      });
      return { created, txRef, receiptNumber };
    });
    const { txRef, receiptNumber } = payment;

    const webAppUrl =
      process.env.WEB_APP_URL?.trim() || 'http://localhost:3000';
    const apiUrl =
      process.env.API_PUBLIC_URL?.trim() || 'http://localhost:3001';
    const phone = this.normalizeEthiopianPhone(parent.phone);

    let checkout_url: string;
    try {
      ({ checkout_url } = await this.chapaService.initializeTransaction({
        amount: String(amountCents / 100),
        currency: CHAPA_CURRENCY,
        email: parent.email,
        first_name: parent.firstName,
        last_name: parent.lastName,
        ...(phone ? { phone_number: phone } : {}),
        tx_ref: txRef,
        callback_url: `${apiUrl}/payments/chapa/callback`,
        return_url: `${webAppUrl}/parent/fees?chapa_return=1&tx_ref=${encodeURIComponent(txRef)}`,
        customization: {
          title: school?.name ?? 'School fee payment',
          description: `Fee payment for ${summary.student.name}`,
        },
      }));
    } catch (err) {
      await this.prisma.payment.delete({ where: { id: payment.created.id } });
      throw new BadRequestException(
        err instanceof Error
          ? err.message
          : 'Chapa checkout could not be started',
      );
    }

    return {
      checkoutUrl: checkout_url,
      txRef,
      receiptNumber,
      message: 'Redirecting to Chapa checkout…',
    };
  }

  async verifyChapaPaymentForParent(parentId: string, txRef: string) {
    const payment = await this.findChapaPaymentByTxRef(txRef, parentId);
    if (!payment) {
      throw new NotFoundException('Payment not found');
    }

    if (payment.status === PaymentStatus.COMPLETED) {
      return {
        status: 'COMPLETED',
        receiptNumber: payment.receiptNumber,
        message: 'Payment confirmed. Receipt is ready.',
        receipt: await this.getPaymentReceipt(payment.schoolId, payment.id),
      };
    }

    if (payment.status !== PaymentStatus.PENDING) {
      throw new BadRequestException('Payment is no longer pending');
    }

    const receipt = await this.completeChapaPayment(txRef);
    return {
      status: 'COMPLETED',
      receiptNumber: payment.receiptNumber,
      message: 'Payment confirmed. Thank you!',
      receipt,
    };
  }

  async completeChapaPayment(txRef: string) {
    const payment = await this.findChapaPaymentByTxRef(txRef);
    if (!payment) {
      throw new NotFoundException('Chapa payment not found');
    }
    const block = chapaCompletionBlock(payment.status);
    if (block && block !== 'already-completed') {
      throw new BadRequestException(block);
    }

    let verified;
    try {
      verified = await this.chapaService.verifyTransaction(txRef);
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : 'Chapa verification failed',
      );
    }
    const verification: ProviderVerification = {
      status: verified.status,
      amount: verified.amount,
      currency: verified.currency,
      txRef: verified.tx_ref,
      providerReference: verified.reference,
    };
    try {
      assertChapaVerification(
        {
          txRef,
          amountCents: payment.amountCents,
          currency: CHAPA_CURRENCY,
          reference: payment.reference,
        },
        verification,
      );
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : 'Chapa verification failed',
      );
    }
    if (
      block === 'already-completed' &&
      !completedChapaRetryMatches(
        payment.reference,
        verification.txRef,
        verification.providerReference,
      )
    ) {
      throw new BadRequestException(
        'Chapa transaction does not belong to this payment',
      );
    }
    if (block === 'already-completed') {
      return this.getPaymentReceipt(payment.schoolId, payment.id);
    }

    try {
      return await this.approvePendingPayment(
        payment.schoolId,
        payment.id,
        payment.submittedBy ?? 'chapa',
        verification,
      );
    } catch (err) {
      const raced =
        err instanceof BadRequestException || err instanceof NotFoundException;
      const current = raced
        ? await this.prisma.payment.findFirst({
            where: { id: payment.id, schoolId: payment.schoolId },
            select: { status: true, reference: true },
          })
        : null;
      if (
        current?.status === PaymentStatus.COMPLETED &&
        completedChapaRetryMatches(
          current.reference,
          verification.txRef,
          verification.providerReference,
        )
      ) {
        return this.getPaymentReceipt(payment.schoolId, payment.id);
      }
      throw err;
    }
  }

  private findChapaPaymentByTxRef(txRef: string, parentId?: string) {
    return this.prisma.payment.findFirst({
      where: {
        method: PaymentMethod.CHAPA,
        ...(parentId ? { submittedBy: parentId } : {}),
        OR: [{ reference: txRef }, { reference: { startsWith: `${txRef}|` } }],
      },
    });
  }

  private normalizeEthiopianPhone(
    phone: string | null | undefined,
  ): string | null {
    if (!phone?.trim()) return null;
    const digits = phone.replace(/\D/g, '');
    if (digits.length === 10 && /^0[79]/.test(digits)) return digits;
    if (digits.length === 12 && digits.startsWith('251')) {
      return `0${digits.slice(3)}`;
    }
    return null;
  }

  async submitParentPayment(
    parentId: string,
    schoolId: string,
    studentProfileId: string,
    input: {
      amountCents: number;
      reference: string;
      method?: 'BANK_TRANSFER' | 'TELEBIRR';
      proofUrl?: string;
      notes?: string;
    },
  ) {
    await this.assertParentAccess(parentId, studentProfileId);
    await this.subscriptionsService.assertActive(schoolId);

    const method =
      input.method === 'TELEBIRR'
        ? PaymentMethod.TELEBIRR
        : PaymentMethod.BANK_TRANSFER;

    const school = await this.prisma.school.findUnique({
      where: { id: schoolId },
      select: {
        bankName: true,
        bankAccountNumber: true,
        telebirrNumber: true,
      },
    });
    if (method === PaymentMethod.TELEBIRR && !school?.telebirrNumber?.trim()) {
      throw new BadRequestException(
        'This school has not published a Telebirr number yet',
      );
    }
    if (
      method === PaymentMethod.BANK_TRANSFER &&
      !(school?.bankName?.trim() && school?.bankAccountNumber?.trim())
    ) {
      throw new BadRequestException(
        'This school has not published a bank account yet',
      );
    }
    if (!input.proofUrl?.trim()) {
      throw new BadRequestException(
        'Upload the Successful / Thank you receipt screenshot',
      );
    }
    const proof = input.proofUrl.trim();
    if (
      !/^data:image\/(jpeg|jpg|png|webp|gif);base64,/i.test(proof) &&
      !/^https:\/\//i.test(proof)
    ) {
      throw new BadRequestException(
        'Receipt must be an image upload or an https link',
      );
    }

    const summary = await this.getStudentFinanceSummary(
      schoolId,
      studentProfileId,
    );
    if (input.amountCents > summary.availableCents) {
      throw new BadRequestException(
        `Amount cannot exceed available balance (${formatEtb(summary.availableCents)})`,
      );
    }

    const methodLabel =
      method === PaymentMethod.TELEBIRR ? 'Telebirr' : 'bank transfer';

    const payment = await this.prisma.$transaction(async (tx) => {
      const receiptNumber = await allocateReceiptNumber(tx);
      const drafts = await planHoldsForAmount(
        tx,
        schoolId,
        studentProfileId,
        input.amountCents,
      );
      const attribution = paymentAttributionData(drafts);
      const created = await tx.payment.create({
        data: {
          schoolId,
          studentProfileId,
          receiptNumber,
          amountCents: input.amountCents,
          method,
          status: PaymentStatus.PENDING,
          reference: input.reference.trim(),
          proofUrl: input.proofUrl?.trim() || null,
          submittedBy: parentId,
          notes:
            input.notes?.trim() ||
            `Parent ${methodLabel} — awaiting finance verification`,
          branchAttribution: attribution.branchAttribution,
          branchId: attribution.branchId,
        },
      });
      await lockPayments(tx, [created.id]);
      await tx.paymentFeeHold.createMany({
        data: drafts.map((draft) => ({
          paymentId: created.id,
          schoolId,
          studentProfileId,
          studentFeeId: draft.studentFeeId,
          installmentId: draft.installmentId,
          amountCents: draft.amountCents,
        })),
      });
      return created;
    });

    return {
      paymentId: payment.id,
      receiptNumber: payment.receiptNumber,
      status: 'PENDING',
      message:
        'Payment submitted for verification. You will receive an in-app notification when finance approves it.',
    };
  }

  /** @deprecated use submitParentPayment */
  async createPendingPayment(
    parentId: string,
    schoolId: string,
    studentProfileId: string,
    amountCents: number,
    method: PaymentMethod,
  ) {
    return this.submitParentPayment(parentId, schoolId, studentProfileId, {
      amountCents,
      reference: `PAY-${Date.now()}`,
      notes: `Method: ${method}`,
    });
  }

  async listPendingPayments(schoolId: string) {
    const rows = await this.prisma.payment.findMany({
      where: { schoolId, status: PaymentStatus.PENDING },
      orderBy: { createdAt: 'desc' },
      include: {
        studentProfile: {
          include: {
            user: { select: { firstName: true, lastName: true } },
            grade: { select: { name: true } },
            section: { select: { name: true } },
          },
        },
      },
    });

    return rows.map((p) => ({
      id: p.id,
      receiptNumber: p.receiptNumber,
      amountCents: p.amountCents,
      method: p.method,
      reference: p.reference,
      proofUrl: p.proofUrl,
      notes: p.notes,
      submittedAt: p.createdAt,
      student: {
        profileId: p.studentProfileId,
        name: `${p.studentProfile.user.firstName} ${p.studentProfile.user.lastName}`,
        grade: p.studentProfile.grade.name,
        section: p.studentProfile.section?.name ?? null,
      },
    }));
  }

  async approvePendingPayment(
    schoolId: string,
    paymentId: string,
    recordedBy: string,
    chapaVerification?: ProviderVerification,
  ) {
    await this.subscriptionsService.assertActive(schoolId);

    const pending = await this.prisma.payment.findFirst({
      where: { id: paymentId, schoolId, status: PaymentStatus.PENDING },
      include: { holds: true },
    });
    if (!pending) {
      throw new NotFoundException('Pending payment not found');
    }
    if (!staffMayApprovePayment(pending.method) && !chapaVerification) {
      throw new BadRequestException(
        'Chapa payments are completed only after the provider verifies the transaction',
      );
    }
    if (pending.method !== PaymentMethod.CHAPA && chapaVerification) {
      throw new BadRequestException(
        'Provider verification does not apply to this payment',
      );
    }
    if (pending.holds.length === 0) {
      throw new BadRequestException('Pending payment has no fee reservation');
    }

    const touchedFeeIds = new Set<string>();

    await this.prisma.$transaction(async (tx) => {
      await lockStudentFees(
        tx,
        pending.holds.map((hold) => hold.studentFeeId),
      );
      await lockInstallments(
        tx,
        pending.holds.flatMap((hold) =>
          hold.installmentId ? [hold.installmentId] : [],
        ),
      );
      await lockPayments(tx, [pending.id]);
      const again = await tx.payment.findFirst({
        where: { id: pending.id, schoolId },
        include: { holds: true },
      });
      if (!again || again.status !== PaymentStatus.PENDING) {
        throw new BadRequestException('Payment is no longer pending');
      }
      if (chapaVerification) {
        try {
          assertChapaVerification(
            {
              txRef: chapaVerification.txRef,
              amountCents: again.amountCents,
              currency: CHAPA_CURRENCY,
              reference: again.reference,
            },
            chapaVerification,
          );
        } catch (err) {
          throw new BadRequestException(
            err instanceof Error ? err.message : 'Chapa verification failed',
          );
        }
        const others = await tx.payment.findMany({
          where: {
            id: { not: again.id },
            method: PaymentMethod.CHAPA,
            OR: [
              { reference: chapaVerification.providerReference },
              {
                reference: {
                  endsWith: `|${chapaVerification.providerReference}`,
                },
              },
            ],
          },
          select: { reference: true },
        });
        if (
          providerReferenceConflict(
            others.map((row) => row.reference ?? ''),
            chapaVerification.txRef,
            chapaVerification.providerReference,
          )
        ) {
          throw new BadRequestException(
            'Chapa provider reference is already used',
          );
        }
      }
      const drafts = again.holds.map((hold) => ({
        studentFeeId: hold.studentFeeId,
        installmentId: hold.installmentId,
        amountCents: hold.amountCents,
        branchId: null as string | null,
      }));
      const holdSum = drafts.reduce((sum, draft) => sum + draft.amountCents, 0);
      if (holdSum !== again.amountCents) {
        throw new BadRequestException(
          'Reserved amount does not match the payment',
        );
      }
      await assertTargetsAvailable(
        tx,
        schoolId,
        again.studentProfileId,
        drafts,
        again.id,
      );
      for (const draft of drafts) {
        await tx.paymentAllocation.create({
          data: {
            paymentId: again.id,
            studentFeeId: draft.studentFeeId,
            installmentId: draft.installmentId,
            amountCents: draft.amountCents,
          },
        });
        if (draft.installmentId) {
          await tx.feeInstallment.update({
            where: { id: draft.installmentId },
            data: { paidAmountCents: { increment: draft.amountCents } },
          });
        }
        await tx.studentFee.update({
          where: { id: draft.studentFeeId },
          data: { paidAmountCents: { increment: draft.amountCents } },
        });
        touchedFeeIds.add(draft.studentFeeId);
      }
      await tx.paymentFeeHold.deleteMany({ where: { paymentId: again.id } });
      await tx.payment.update({
        where: { id: again.id },
        data: {
          status: PaymentStatus.COMPLETED,
          recordedBy,
          paidAt: new Date(),
          ...(chapaVerification
            ? {
                reference: `${chapaVerification.txRef}|${chapaVerification.providerReference}`,
                notes: `Chapa payment confirmed (ref ${chapaVerification.providerReference})`,
              }
            : {}),
        },
      });
    });

    for (const feeId of touchedFeeIds) {
      await this.recalcFeeStatus(feeId);
      await this.promotion?.confirmRegistrationFromFee(feeId);
    }

    await this.notifyParentPaymentApproved(
      schoolId,
      pending.id,
      pending.studentProfileId,
      pending.amountCents,
      pending.receiptNumber,
    );

    return this.getPaymentReceipt(schoolId, pending.id);
  }

  async rejectPendingPayment(
    schoolId: string,
    paymentId: string,
    recordedBy: string,
    reason?: string,
  ) {
    const pending = await this.prisma.payment.findFirst({
      where: { id: paymentId, schoolId, status: PaymentStatus.PENDING },
      include: { holds: true },
    });
    if (!pending) {
      throw new NotFoundException('Pending payment not found');
    }

    await this.prisma.$transaction(async (tx) => {
      await lockStudentFees(
        tx,
        pending.holds.map((hold) => hold.studentFeeId),
      );
      await lockInstallments(
        tx,
        pending.holds.flatMap((hold) =>
          hold.installmentId ? [hold.installmentId] : [],
        ),
      );
      await lockPayments(tx, [pending.id]);
      const again = await tx.payment.findFirst({
        where: { id: pending.id, schoolId },
      });
      if (!again || again.status !== PaymentStatus.PENDING) {
        throw new BadRequestException('Payment is no longer pending');
      }
      await tx.paymentFeeHold.deleteMany({ where: { paymentId: pending.id } });
      await tx.payment.update({
        where: { id: pending.id },
        data: {
          status: PaymentStatus.FAILED,
          recordedBy,
          notes: reason?.trim()
            ? `Rejected: ${reason.trim()}`
            : 'Rejected by finance office',
        },
      });
    });

    return { id: pending.id, status: 'FAILED' };
  }

  private buildAutoAllocations(
    fees: { id: string; balanceCents: number; dueDate: Date | string }[],
    amountCents: number,
  ): { studentFeeId: string; amountCents: number }[] {
    const sorted = [...fees].sort(
      (a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime(),
    );
    let remaining = amountCents;
    const allocations: { studentFeeId: string; amountCents: number }[] = [];
    for (const fee of sorted) {
      if (remaining <= 0) break;
      const alloc = Math.min(remaining, fee.balanceCents);
      if (alloc > 0) {
        allocations.push({ studentFeeId: fee.id, amountCents: alloc });
        remaining -= alloc;
      }
    }
    if (remaining > 0) {
      throw new BadRequestException(
        'Payment amount exceeds outstanding fee balances',
      );
    }
    return allocations;
  }

  private async notifyParentPaymentApproved(
    schoolId: string,
    paymentId: string,
    studentProfileId: string,
    amountCents: number,
    receiptNumber: string,
  ) {
    const links = await this.prisma.parentStudent.findMany({
      where: { studentId: studentProfileId },
      select: { parentId: true },
    });
    if (links.length === 0) return;

    const student = await this.prisma.studentProfile.findUnique({
      where: { id: studentProfileId },
      include: { user: { select: { firstName: true, lastName: true } } },
    });
    const name = student
      ? `${student.user.firstName} ${student.user.lastName}`
      : 'your child';
    const childName = student?.user.firstName ?? 'your child';

    await this.prisma.parentNotification.createMany({
      data: links.map((l) => ({
        schoolId,
        parentId: l.parentId,
        studentProfileId,
        title: 'Payment confirmed',
        body: `${formatEtb(amountCents)} for ${name} was verified.\nReceipt #: ${receiptNumber}`,
      })),
    });

    try {
      await this.email?.notifyParents({
        schoolId,
        preference: 'paymentConfirmationEnabled',
        category: 'payment_receipt',
        templateId: 'payment_receipt',
        messages: links.map((link) => ({
          parentId: link.parentId,
          idempotencyKey: `payment-receipt:${paymentId}:${link.parentId}`,
          vars: {
            childName,
            amount: formatEtb(amountCents),
            receiptNumber,
          },
        })),
      });
    } catch {
      // In-app payment notice is already stored.
    }
  }

  private async assertParentAccess(parentId: string, studentProfileId: string) {
    const link = await this.prisma.parentStudent.findUnique({
      where: {
        parentId_studentId: { parentId, studentId: studentProfileId },
      },
    });
    if (!link) {
      throw new NotFoundException('Student not linked to this parent');
    }
  }

  async assertParentCanViewStudent(
    role: string,
    userId: string,
    schoolId: string,
    studentProfileId: string,
    permissions: readonly string[] = [],
  ) {
    const student = await this.prisma.studentProfile.findFirst({
      where: { id: studentProfileId },
      select: { schoolId: true, userId: true },
    });
    const parentLinked =
      role === 'parent' && student?.schoolId === schoolId
        ? !!(await this.prisma.parentStudent.findUnique({
            where: {
              parentId_studentId: {
                parentId: userId,
                studentId: studentProfileId,
              },
            },
          }))
        : false;
    const decision = studentSummaryDecision({
      actor: { id: userId, role, schoolId, permissions },
      student,
      parentLinked,
    });
    if (decision === 'allow') return;
    if (decision === 'forbidden') {
      throw new ForbiddenException('Insufficient permissions');
    }
    if (role === 'parent' && student?.schoolId === schoolId) {
      throw new NotFoundException('Student not linked to this parent');
    }
    throw new NotFoundException('Student not found');
  }
}
