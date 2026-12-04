import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  PromotionOutcome,
  StudentFeeStatus,
  StudentRecordStatus,
} from '@prisma/client';

const AWAITING_REGISTRATION = 'awaiting-registration';
import { PrismaService } from '../prisma/prisma.service';
import { AcademicEnrollmentService } from './academic-enrollment.service';
import { ExecutePromotionDto } from './dto/execute-promotion.dto';

@Injectable()
export class AcademicPromotionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly enrollment: AcademicEnrollmentService,
  ) {}

  async getPreview(schoolId: string, fromYearId: string) {
    const fromYear = await this.prisma.academicYear.findFirst({
      where: { id: fromYearId, schoolId },
    });
    if (!fromYear) throw new NotFoundException('Academic year not found');

    const grades = await this.prisma.grade.findMany({
      where: { schoolId },
      orderBy: { sortOrder: 'asc' },
    });

    const otherYears = await this.prisma.academicYear.findMany({
      where: { schoolId, id: { not: fromYearId } },
      orderBy: { startDate: 'desc' },
    });

    const suggestedToYear =
      otherYears.find(
        (y) => !y.isCurrent && y.startDate > fromYear.startDate,
      ) ??
      otherYears[0] ??
      null;

    const mappings = await Promise.all(
      grades.map(async (grade, index) => {
        const studentCount = await this.prisma.studentProfile.count({
          where: { schoolId, gradeId: grade.id },
        });
        const next = grades[index + 1];
        return {
          fromGradeId: grade.id,
          fromGradeName: grade.name,
          studentCount,
          suggestedToGradeId: next?.id ?? null,
          suggestedToGradeName: next?.name ?? 'Graduate / leave',
        };
      }),
    );

    const enrollmentCount = await this.prisma.studentEnrollment.count({
      where: { schoolId, academicYearId: fromYearId },
    });

    return {
      fromYear: {
        id: fromYear.id,
        name: fromYear.name,
        isCurrent: fromYear.isCurrent,
        enrollmentRecords: enrollmentCount,
      },
      suggestedToYear: suggestedToYear
        ? { id: suggestedToYear.id, name: suggestedToYear.name }
        : null,
      availableTargetYears: otherYears.map((y) => ({
        id: y.id,
        name: y.name,
        isCurrent: y.isCurrent,
      })),
      mappings,
      totalStudents: mappings.reduce((s, m) => s + m.studentCount, 0),
    };
  }

  async getRoster(
    schoolId: string,
    fromYearId: string,
    mappings: { fromGradeId: string; toGradeId?: string | null }[],
  ) {
    const fromYear = await this.prisma.academicYear.findFirst({
      where: { id: fromYearId, schoolId },
    });
    if (!fromYear) throw new NotFoundException('Academic year not found');

    const grades = await this.prisma.grade.findMany({
      where: { schoolId },
      select: { id: true, name: true },
    });
    const gradeName = new Map(grades.map((g) => [g.id, g.name]));

    const groups = [];
    for (const map of mappings) {
      if (!map.toGradeId) continue;
      if (!gradeName.has(map.fromGradeId) || !gradeName.has(map.toGradeId)) {
        throw new BadRequestException('Unknown grade in placement');
      }
      const students = await this.prisma.studentProfile.findMany({
        where: { schoolId, gradeId: map.fromGradeId },
        include: {
          user: { select: { firstName: true, lastName: true } },
          section: { select: { name: true } },
        },
        orderBy: [{ user: { lastName: 'asc' } }, { user: { firstName: 'asc' } }],
      });
      const sections = await this.prisma.section.findMany({
        where: { gradeId: map.toGradeId },
        orderBy: { name: 'asc' },
        select: { id: true, name: true },
      });
      const marks = await this.yearMarks(
        schoolId,
        fromYearId,
        students.map((s) => s.id),
      );
      groups.push({
        fromGradeId: map.fromGradeId,
        fromGradeName: gradeName.get(map.fromGradeId),
        toGradeId: map.toGradeId,
        toGradeName: gradeName.get(map.toGradeId),
        sections,
        students: students.map((s) => ({
          id: s.id,
          name: `${s.user.firstName} ${s.user.lastName}`.trim(),
          gender: s.gender,
          fromSectionName: s.section?.name ?? null,
          mark: marks.get(s.id) ?? null,
        })),
      });
    }
    return { groups };
  }

  private async yearMarks(
    schoolId: string,
    academicYearId: string,
    studentIds: string[],
  ) {
    const marks = new Map<string, number>();
    if (!studentIds.length) return marks;
    const rows = await this.prisma.$queryRaw<
      Array<{ id: string; mark: number | string | null }>
    >(Prisma.sql`
      SELECT s."studentProfileId" AS id,
             ROUND(
               (
                 SUM((s.score::float / NULLIF(a."maxScore", 0)) * a."weightPercent")
                 / NULLIF(SUM(a."weightPercent"), 0)
               ) * 100
             , 1) AS mark
      FROM "StudentAssessmentScore" s
      JOIN "Assessment" a ON a.id = s."assessmentId"
      JOIN "AcademicTerm" t ON t.id = a."termId"
      WHERE a."schoolId" = ${schoolId}
        AND t."academicYearId" = ${academicYearId}
        AND s."studentProfileId" IN (${Prisma.join(studentIds)})
      GROUP BY s."studentProfileId"
    `);
    for (const row of rows) {
      const mark = row.mark == null ? null : Number(row.mark);
      if (mark != null && Number.isFinite(mark)) marks.set(row.id, mark);
    }
    return marks;
  }

  async execute(schoolId: string, dto: ExecutePromotionDto) {
    const fromYear = await this.prisma.academicYear.findFirst({
      where: { id: dto.fromYearId, schoolId },
    });
    if (!fromYear) throw new NotFoundException('From academic year not found');

    const toYear = await this.prisma.academicYear.findFirst({
      where: { id: dto.toYearId, schoolId },
    });
    if (!toYear) throw new NotFoundException('Target academic year not found');

    if (fromYear.id === toYear.id) {
      throw new BadRequestException('From and target year must be different');
    }

    const gradeIds = new Set(
      (
        await this.prisma.grade.findMany({
          where: { schoolId },
          select: { id: true },
        })
      ).map((g) => g.id),
    );

    for (const m of dto.mappings) {
      if (!gradeIds.has(m.fromGradeId)) {
        throw new BadRequestException(`Unknown grade: ${m.fromGradeId}`);
      }
      if (m.toGradeId && !gradeIds.has(m.toGradeId)) {
        throw new BadRequestException(`Unknown target grade: ${m.toGradeId}`);
      }
    }

    const placementByStudent = new Map<string, string | null>();
    if (dto.placements?.length) {
      const sections = await this.prisma.section.findMany({
        where: { grade: { schoolId } },
        select: { id: true, gradeId: true },
      });
      const sectionGrade = new Map(sections.map((s) => [s.id, s.gradeId]));
      const profiles = await this.prisma.studentProfile.findMany({
        where: {
          schoolId,
          id: { in: dto.placements.map((p) => p.studentProfileId) },
        },
        select: { id: true, gradeId: true },
      });
      const profileGrade = new Map(profiles.map((p) => [p.id, p.gradeId]));
      const targetOf = new Map(
        dto.mappings.map((m) => [m.fromGradeId, m.toGradeId ?? null]),
      );
      for (const placement of dto.placements) {
        const fromGradeId = profileGrade.get(placement.studentProfileId);
        if (!fromGradeId) {
          throw new BadRequestException('Unknown student in placement');
        }
        const toGradeId = targetOf.get(fromGradeId) ?? null;
        if (placement.sectionId) {
          if (!toGradeId || sectionGrade.get(placement.sectionId) !== toGradeId) {
            throw new BadRequestException(
              'Section does not belong to the grade this student is moving to',
            );
          }
        }
        placementByStudent.set(
          placement.studentProfileId,
          placement.sectionId ?? null,
        );
      }
    }

    const summary = {
      promoted: 0,
      graduated: 0,
      skipped: 0,
      fromYearId: fromYear.id,
      toYearId: toYear.id,
    };

    await this.prisma.$transaction(async (tx) => {
      for (const map of dto.mappings) {
        const students = await tx.studentProfile.findMany({
          where: {
            schoolId,
            gradeId: map.fromGradeId,
            status: StudentRecordStatus.ACTIVE,
          },
          include: { section: { select: { name: true } } },
        });

        for (const student of students) {
          await tx.studentEnrollment.upsert({
            where: {
              studentProfileId_academicYearId: {
                studentProfileId: student.id,
                academicYearId: fromYear.id,
              },
            },
            create: {
              schoolId,
              studentProfileId: student.id,
              academicYearId: fromYear.id,
              gradeId: map.fromGradeId,
              sectionId: student.sectionId,
              isCurrent: true,
              promotionOutcome: PromotionOutcome.PROMOTED,
            },
            update: {
              gradeId: map.fromGradeId,
              sectionId: student.sectionId,
              isCurrent: true,
              promotionOutcome: PromotionOutcome.PROMOTED,
            },
          });

          if (!map.toGradeId) {
            await tx.studentEnrollment.update({
              where: {
                studentProfileId_academicYearId: {
                  studentProfileId: student.id,
                  academicYearId: fromYear.id,
                },
              },
              data: { promotionOutcome: PromotionOutcome.GRADUATED },
            });
            await tx.studentProfile.update({
              where: { id: student.id },
              data: {
                status: StudentRecordStatus.GRADUATED,
                graduatedAt: new Date(),
              },
            });
            summary.graduated += 1;
            continue;
          }

          let newSectionId: string | null = null;
          if (placementByStudent.has(student.id)) {
            newSectionId = placementByStudent.get(student.id) ?? null;
          } else if (student.section?.name) {
            const matched = await tx.section.findFirst({
              where: {
                gradeId: map.toGradeId,
                name: student.section.name,
              },
            });
            newSectionId = matched?.id ?? null;
          }

          const alreadyRegistered = await tx.studentEnrollment.findUnique({
            where: {
              studentProfileId_academicYearId: {
                studentProfileId: student.id,
                academicYearId: toYear.id,
              },
            },
          });
          if (
            alreadyRegistered?.isCurrent &&
            alreadyRegistered.promotionOutcome === PromotionOutcome.ENROLLED
          ) {
            summary.skipped += 1;
            continue;
          }

          await tx.studentEnrollment.upsert({
            where: {
              studentProfileId_academicYearId: {
                studentProfileId: student.id,
                academicYearId: toYear.id,
              },
            },
            create: {
              schoolId,
              studentProfileId: student.id,
              academicYearId: toYear.id,
              gradeId: map.toGradeId,
              sectionId: newSectionId,
              isCurrent: false,
              promotionOutcome: PromotionOutcome.PROMOTED,
              promotionNote: AWAITING_REGISTRATION,
            },
            update: {
              gradeId: map.toGradeId,
              sectionId: newSectionId,
              isCurrent: false,
              promotionOutcome: PromotionOutcome.PROMOTED,
              promotionNote: AWAITING_REGISTRATION,
            },
          });

          summary.promoted += 1;
        }
      }
    });

    return {
      ...summary,
      message: `Saved next-year places for ${summary.promoted} students. They stay in this year's class until the registration fee is paid. ${summary.graduated} marked as graduates.`,
    };
  }

  async listAwaiting(schoolId: string, academicYearId: string) {
    const year = await this.prisma.academicYear.findFirst({
      where: { id: academicYearId, schoolId },
    });
    if (!year) throw new NotFoundException('Academic year not found');

    const rows = await this.prisma.studentEnrollment.findMany({
      where: {
        schoolId,
        academicYearId,
        promotionNote: AWAITING_REGISTRATION,
        studentProfile: { status: StudentRecordStatus.ACTIVE },
      },
      include: {
        grade: { select: { name: true } },
        section: { select: { name: true } },
        studentProfile: {
          include: {
            user: { select: { firstName: true, lastName: true, externalRef: true } },
            grade: { select: { name: true } },
            section: { select: { name: true } },
          },
        },
      },
      orderBy: { studentProfile: { user: { lastName: 'asc' } } },
    });

    const fees = await this.prisma.studentFee.findMany({
      where: {
        schoolId,
        academicYearId,
        studentProfileId: { in: rows.map((row) => row.studentProfileId) },
        feeType: { code: 'REGISTRATION' },
      },
      select: {
        studentProfileId: true,
        status: true,
        amountDueCents: true,
        paidAmountCents: true,
      },
    });

    return {
      year: { id: year.id, name: year.name },
      students: rows.map((row) => {
        const own = fees.filter((fee) => fee.studentProfileId === row.studentProfileId);
        const registration = registrationState(own);
        return {
          studentProfileId: row.studentProfileId,
          name: `${row.studentProfile.user.firstName} ${row.studentProfile.user.lastName}`.trim(),
          studentId: row.studentProfile.user.externalRef,
          currentGrade: row.studentProfile.grade.name,
          currentSection: row.studentProfile.section?.name ?? null,
          nextGrade: row.grade.name,
          nextSection: row.section?.name ?? null,
          registration,
        };
      }),
    };
  }

  async confirmRegistration(
    schoolId: string,
    studentProfileId: string,
    academicYearId: string,
    silent = false,
  ) {
    const planned = await this.prisma.studentEnrollment.findFirst({
      where: {
        schoolId,
        studentProfileId,
        academicYearId,
        promotionNote: AWAITING_REGISTRATION,
      },
    });
    if (!planned) {
      if (silent) return null;
      throw new BadRequestException('This student has no next-year place yet');
    }

    const fees = await this.prisma.studentFee.findMany({
      where: {
        schoolId,
        studentProfileId,
        academicYearId,
        feeType: { code: 'REGISTRATION' },
      },
      select: { status: true, amountDueCents: true },
    });
    if (!registrationReady(fees)) {
      if (silent) return null;
      throw new BadRequestException(
        fees.length
          ? 'Registration fee is not paid yet'
          : 'Assign the registration fee for this year first',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.studentEnrollment.updateMany({
        where: { studentProfileId, isCurrent: true },
        data: { isCurrent: false },
      });
      await tx.studentEnrollment.update({
        where: { id: planned.id },
        data: {
          isCurrent: true,
          promotionOutcome: PromotionOutcome.ENROLLED,
          promotionNote: null,
        },
      });
      await tx.studentProfile.update({
        where: { id: studentProfileId },
        data: {
          gradeId: planned.gradeId,
          sectionId: planned.sectionId,
          status: StudentRecordStatus.ACTIVE,
        },
      });
    });

    return { registered: true, studentProfileId, academicYearId };
  }

  async confirmRegistrationFromFee(studentFeeId: string) {
    const fee = await this.prisma.studentFee.findUnique({
      where: { id: studentFeeId },
      include: { feeType: { select: { code: true } } },
    });
    if (!fee || fee.feeType.code !== 'REGISTRATION') return null;
    if (
      fee.status !== StudentFeeStatus.PAID &&
      fee.status !== StudentFeeStatus.SCHOLARSHIP
    ) {
      return null;
    }
    return this.confirmRegistration(
      fee.schoolId,
      fee.studentProfileId,
      fee.academicYearId,
      true,
    );
  }

  async leaveWithoutRegistering(schoolId: string, studentProfileId: string) {
    const profile = await this.prisma.studentProfile.findFirst({
      where: { id: studentProfileId, schoolId },
    });
    if (!profile) throw new NotFoundException('Student not found');
    if (profile.status === StudentRecordStatus.GRADUATED) {
      throw new BadRequestException('This student already graduated');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.studentEnrollment.deleteMany({
        where: {
          schoolId,
          studentProfileId,
          promotionNote: AWAITING_REGISTRATION,
        },
      });
      await tx.studentProfile.update({
        where: { id: studentProfileId },
        data: { status: StudentRecordStatus.WITHDRAWN },
      });
    });

    return { studentProfileId, status: StudentRecordStatus.WITHDRAWN };
  }
}

function registrationReady(
  fees: { status: StudentFeeStatus; amountDueCents: number }[],
) {
  return (
    fees.length > 0 &&
    fees.every(
      (fee) =>
        fee.amountDueCents <= 0 ||
        fee.status === StudentFeeStatus.PAID ||
        fee.status === StudentFeeStatus.SCHOLARSHIP,
    )
  );
}

function registrationState(
  fees: { status: StudentFeeStatus; amountDueCents: number; paidAmountCents: number }[],
) {
  if (!fees.length) return 'none' as const;
  if (registrationReady(fees)) return 'paid' as const;
  if (fees.some((fee) => fee.paidAmountCents > 0)) return 'partial' as const;
  return 'unpaid' as const;
}
