import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ExamAttendanceStatus, ExamScheduleStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SaveExamAttendanceDto } from './dto/exam-schedule.dto';

@Injectable()
export class ExamAttendanceService {
  constructor(private readonly prisma: PrismaService) {}

  async listRooms(schoolId: string, scheduleId: string, userId: string) {
    const schedule = await this.publishedSchedule(schoolId, scheduleId);
    const plan = await this.latestPlan(schoolId, scheduleId);
    const rooms = (plan?.rooms ?? []).filter((room) =>
      room.invigilators.some((row) => row.userId === userId),
    );
    return {
      dates: schedule.days
        .filter((day) => !day.isStudyDay)
        .map((day) => ({
          examDate: dateKey(day.examDate),
          isToday: dateKey(day.examDate) === addisToday(),
        }))
        .sort((a, b) => a.examDate.localeCompare(b.examDate)),
      rooms: rooms.map((room) => ({
        roomId: room.id,
        name: room.name,
        roomRef: room.roomRef,
        studentCount: room._count.assignments,
        assignedDates: room.invigilators
          .filter((row) => row.userId === userId)
          .map((row) => dateKey(row.examDate))
          .sort(),
      })),
    };
  }

  async getRoster(
    schoolId: string,
    scheduleId: string,
    roomId: string,
    userId: string,
    examDate: string,
  ) {
    const date = await this.assertExamDate(schoolId, scheduleId, examDate);
    const room = await this.ownedRoom(schoolId, scheduleId, roomId, userId, date);
    return this.roster(schoolId, room, date);
  }

  async saveRoster(
    schoolId: string,
    scheduleId: string,
    roomId: string,
    userId: string,
    dto: SaveExamAttendanceDto,
  ) {
    const date = await this.assertExamDate(schoolId, scheduleId, dto.examDate);
    const room = await this.ownedRoom(schoolId, scheduleId, roomId, userId, date);
    const allowed = new Set(room.assignments.map((row) => row.studentProfileId));
    const incoming = new Map<string, ExamAttendanceStatus>();
    for (const mark of dto.marks ?? []) {
      if (!allowed.has(mark.studentProfileId)) {
        throw new BadRequestException('A student on this roll is not seated in your room');
      }
      incoming.set(
        mark.studentProfileId,
        mark.status === 'present'
          ? ExamAttendanceStatus.PRESENT
          : ExamAttendanceStatus.ABSENT,
      );
    }
    if (incoming.size !== allowed.size) {
      throw new BadRequestException('Mark every student before saving');
    }

    await this.prisma.$transaction(
      [...incoming.entries()].map(([studentProfileId, status]) =>
        this.prisma.examRoomAttendance.upsert({
          where: {
            roomId_examDate_studentProfileId: {
              roomId,
              examDate: date,
              studentProfileId,
            },
          },
          create: {
            schoolId,
            roomId,
            examDate: date,
            studentProfileId,
            status,
            recordedById: userId,
          },
          update: { status, recordedById: userId },
        }),
      ),
    );

    return this.roster(schoolId, room, date);
  }

  async overview(schoolId: string, scheduleId: string, rawDate?: string) {
    const schedule = await this.prisma.examSchedule.findFirst({
      where: { id: scheduleId, schoolId },
      select: { days: { select: { examDate: true, isStudyDay: true } } },
    });
    if (!schedule) throw new NotFoundException('Exam schedule not found');

    const dates = schedule.days
      .filter((day) => !day.isStudyDay)
      .map((day) => ({
        examDate: dateKey(day.examDate),
        isToday: dateKey(day.examDate) === addisToday(),
      }))
      .sort((a, b) => a.examDate.localeCompare(b.examDate));
    const requested = rawDate?.trim().slice(0, 10) ?? '';
    const examDate =
      dates.find((day) => day.examDate === requested)?.examDate ??
      dates.find((day) => day.isToday)?.examDate ??
      dates[0]?.examDate ??
      '';

    const plan = await this.prisma.examSeatingPlan.findFirst({
      where: { scheduleId, schoolId },
      orderBy: { updatedAt: 'desc' },
      include: {
        rooms: {
          orderBy: { sortOrder: 'asc' },
          include: {
            invigilators: {
              select: {
                examDate: true,
                user: { select: { firstName: true, lastName: true } },
              },
            },
            _count: { select: { assignments: true } },
          },
        },
      },
    });
    const rooms = plan?.rooms ?? [];
    const counts =
      examDate && rooms.length
        ? await this.prisma.examRoomAttendance.groupBy({
            by: ['roomId', 'status'],
            where: {
              schoolId,
              examDate: new Date(`${examDate}T00:00:00.000Z`),
              roomId: { in: rooms.map((room) => room.id) },
            },
            _count: { _all: true },
          })
        : [];
    const tally = new Map<string, { present: number; absent: number }>();
    for (const row of counts) {
      const current = tally.get(row.roomId) ?? { present: 0, absent: 0 };
      if (row.status === ExamAttendanceStatus.PRESENT) current.present = row._count._all;
      if (row.status === ExamAttendanceStatus.ABSENT) current.absent = row._count._all;
      tally.set(row.roomId, current);
    }

    return {
      dates,
      examDate,
      rooms: rooms.map((room) => {
        const marked = tally.get(room.id) ?? { present: 0, absent: 0 };
        const studentCount = room._count.assignments;
        return {
          roomId: room.id,
          name: room.name,
          roomRef: room.roomRef,
          studentCount,
          present: marked.present,
          absent: marked.absent,
          unmarked: Math.max(0, studentCount - marked.present - marked.absent),
          invigilators: room.invigilators
            .filter((row) => !examDate || dateKey(row.examDate) === examDate)
            .map((row) => `${row.user.firstName} ${row.user.lastName}`.trim()),
        };
      }),
    };
  }

  async rosterForAdmin(
    schoolId: string,
    scheduleId: string,
    roomId: string,
    rawDate: string,
  ) {
    const date = await this.assertExamDate(schoolId, scheduleId, rawDate, false);
    const plan = await this.latestPlan(schoolId, scheduleId);
    if (!plan?.rooms.some((room) => room.id === roomId)) {
      throw new NotFoundException('Exam room not found');
    }
    const room = await this.roomRecord(schoolId, roomId);
    return this.roster(schoolId, room, date);
  }

  async exportCsv(schoolId: string, fromRaw: string, toRaw: string) {
    const from = fromRaw?.trim().slice(0, 10);
    const to = toRaw?.trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      throw new BadRequestException('Choose a from and to date');
    }
    const rows = await this.prisma.examRoomAttendance.findMany({
      where: {
        schoolId,
        examDate: {
          gte: new Date(`${from}T00:00:00.000Z`),
          lte: new Date(`${to}T00:00:00.000Z`),
        },
      },
      include: {
        room: {
          select: {
            name: true,
            roomRef: true,
            plan: {
              select: {
                title: true,
                schedule: { select: { title: true } },
              },
            },
            assignments: {
              select: { studentProfileId: true, seatNo: true, gradeLabel: true, sectionLabel: true },
            },
          },
        },
        studentProfile: {
          select: {
            user: { select: { firstName: true, lastName: true, externalRef: true } },
          },
        },
        recordedBy: { select: { firstName: true, lastName: true } },
      },
      orderBy: [{ examDate: 'asc' }, { room: { sortOrder: 'asc' } }],
    });

    const header = [
      'Schedule',
      'Exam date',
      'Room',
      'Room ref',
      'Seat',
      'Student',
      'Student ID',
      'Grade',
      'Section',
      'Status',
      'Recorded by',
    ];
    const lines = [header.map(csvCell).join(',')];
    for (const row of rows) {
      const seat = row.room.assignments.find(
        (assignment) => assignment.studentProfileId === row.studentProfileId,
      );
      const student = row.studentProfile.user;
      lines.push(
        [
          row.room.plan.schedule.title,
          dateKey(row.examDate),
          row.room.name,
          row.room.roomRef ?? '',
          seat?.seatNo ?? '',
          `${student.firstName} ${student.lastName}`.trim(),
          student.externalRef ?? '',
          seat?.gradeLabel ?? '',
          seat?.sectionLabel ?? '',
          row.status === ExamAttendanceStatus.PRESENT ? 'Present' : 'Absent',
          `${row.recordedBy.firstName} ${row.recordedBy.lastName}`.trim(),
        ]
          .map(csvCell)
          .join(','),
      );
    }
    return lines.join('\r\n');
  }

  private async roster(
    schoolId: string,
    room: {
      id: string;
      name: string;
      roomRef: string | null;
      assignments: Array<{
        studentProfileId: string;
        seatNo: number;
        studentName: string;
        gradeLabel: string;
        sectionLabel: string | null;
      }>;
    },
    examDate: Date,
  ) {
    const ids = room.assignments.map((row) => row.studentProfileId);
    const marks = ids.length
      ? await this.prisma.examRoomAttendance.findMany({
          where: {
            schoolId,
            roomId: room.id,
            examDate,
            studentProfileId: { in: ids },
          },
          select: { studentProfileId: true, status: true },
        })
      : [];
    const markByStudent = new Map(
      marks.map((mark) => [mark.studentProfileId, mark.status]),
    );
    return {
      roomId: room.id,
      roomName: room.name,
      roomRef: room.roomRef,
      examDate: dateKey(examDate),
      students: room.assignments.map((row) => {
        const status = markByStudent.get(row.studentProfileId);
        return {
          id: row.studentProfileId,
          name: row.studentName,
          gradeLabel: row.gradeLabel,
          sectionLabel: row.sectionLabel,
          seatNo: row.seatNo,
          status:
            status === 'PRESENT' ? 'present' : status === 'ABSENT' ? 'absent' : null,
        };
      }),
    };
  }

  private async publishedSchedule(schoolId: string, scheduleId: string) {
    const schedule = await this.prisma.examSchedule.findFirst({
      where: { id: scheduleId, schoolId, status: ExamScheduleStatus.PUBLISHED },
      select: {
        days: { select: { examDate: true, isStudyDay: true } },
      },
    });
    if (!schedule) throw new NotFoundException('Published exam schedule not found');
    return schedule;
  }

  private async latestPlan(schoolId: string, scheduleId: string) {
    return this.prisma.examSeatingPlan.findFirst({
      where: { scheduleId, schoolId },
      orderBy: { updatedAt: 'desc' },
      include: {
        rooms: {
          orderBy: { sortOrder: 'asc' },
          include: {
            invigilators: { select: { userId: true, examDate: true } },
            _count: { select: { assignments: true } },
          },
        },
      },
    });
  }

  private async ownedRoom(
    schoolId: string,
    scheduleId: string,
    roomId: string,
    userId: string,
    examDate: Date,
  ) {
    const plan = await this.latestPlan(schoolId, scheduleId);
    const room = plan?.rooms.find((row) => row.id === roomId);
    if (!room) throw new NotFoundException('Exam room not found');
    const assigned = room.invigilators.some(
      (row) => row.userId === userId && dateKey(row.examDate) === dateKey(examDate),
    );
    if (!assigned) {
      throw new ForbiddenException('You are not assigned to this exam room on that day');
    }
    const full = await this.roomRecord(schoolId, roomId);
    if (!full) throw new NotFoundException('Exam room not found');
    return full;
  }

  private async roomRecord(schoolId: string, roomId: string) {
    const full = await this.prisma.examSeatingRoom.findFirst({
      where: { id: roomId, schoolId },
      select: {
        id: true,
        name: true,
        roomRef: true,
        assignments: {
          orderBy: { seatNo: 'asc' },
          select: {
            studentProfileId: true,
            seatNo: true,
            studentName: true,
            gradeLabel: true,
            sectionLabel: true,
          },
        },
      },
    });
    if (!full) throw new NotFoundException('Exam room not found');
    return full;
  }

  private async assertExamDate(
    schoolId: string,
    scheduleId: string,
    raw: string,
    publishedOnly = true,
  ) {
    const examDate = raw?.trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(examDate)) {
      throw new BadRequestException('Choose an exam day');
    }
    const schedule = publishedOnly
      ? await this.publishedSchedule(schoolId, scheduleId)
      : await this.prisma.examSchedule.findFirst({
          where: { id: scheduleId, schoolId },
          select: { days: { select: { examDate: true, isStudyDay: true } } },
        });
    if (!schedule) throw new NotFoundException('Exam schedule not found');
    const match = schedule.days.find(
      (day) => !day.isStudyDay && dateKey(day.examDate) === examDate,
    );
    if (!match) throw new BadRequestException('That day is not an exam day');
    return new Date(`${examDate}T00:00:00.000Z`);
  }
}

function dateKey(value: Date) {
  const year = value.getUTCFullYear();
  const month = String(value.getUTCMonth() + 1).padStart(2, '0');
  const day = String(value.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addisToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Addis_Ababa',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function csvCell(value: string | number) {
  const text = String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}
