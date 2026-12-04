import { Weekday } from '@prisma/client';

export type GeneratorLesson = {
  id: string;
  classSubjectId: string;
  gradeId: string;
  sectionId: string | null;
  subjectId: string;
  subjectName: string;
  gradeName: string;
  sectionName: string | null;
  teacherUserId: string | null;
  sessionIndex: number;
  weeklySessions: number;
};

export type GeneratorPlacement = GeneratorLesson & {
  weekday: Weekday;
  periodNumber: number;
};

export type GeneratorInput = {
  weekdays: Weekday[];
  periodNumbers: number[];
  lessons: GeneratorLesson[];
};

export type GeneratorResult = {
  placed: GeneratorPlacement[];
  unplaced: GeneratorLesson[];
};

function classSlotKey(
  gradeId: string,
  sectionId: string | null,
  weekday: Weekday,
  periodNumber: number,
) {
  return `${gradeId}:${sectionId ?? ''}:${weekday}:${periodNumber}`;
}

function teacherSlotKey(
  teacherUserId: string,
  weekday: Weekday,
  periodNumber: number,
) {
  return `${teacherUserId}:${weekday}:${periodNumber}`;
}

function classDayLoad(
  gradeId: string,
  sectionId: string | null,
  weekday: Weekday,
  classBusy: Set<string>,
) {
  const prefix = `${gradeId}:${sectionId ?? ''}:${weekday}:`;
  let count = 0;
  for (const key of classBusy) {
    if (key.startsWith(prefix)) count += 1;
  }
  return count;
}

function teacherDayLoad(
  teacherUserId: string,
  weekday: Weekday,
  teacherBusy: Set<string>,
) {
  const prefix = `${teacherUserId}:${weekday}:`;
  let count = 0;
  for (const key of teacherBusy) {
    if (key.startsWith(prefix)) count += 1;
  }
  return count;
}

/** Prefer weekdays (and periods) with fewer existing lessons so the week fills evenly. */
function orderedWeekdaysForLesson(
  lesson: GeneratorLesson,
  weekdays: Weekday[],
  classBusy: Set<string>,
  teacherBusy: Set<string>,
) {
  return [...weekdays].sort((a, b) => {
    const classLoad =
      classDayLoad(lesson.gradeId, lesson.sectionId, a, classBusy) -
      classDayLoad(lesson.gradeId, lesson.sectionId, b, classBusy);
    if (classLoad !== 0) return classLoad;
    if (lesson.teacherUserId) {
      const teacherLoad =
        teacherDayLoad(lesson.teacherUserId, a, teacherBusy) -
        teacherDayLoad(lesson.teacherUserId, b, teacherBusy);
      if (teacherLoad !== 0) return teacherLoad;
    }
    return weekdays.indexOf(a) - weekdays.indexOf(b);
  });
}

function orderedPeriods(
  periodNumbers: number[],
  weekday: Weekday,
  classBusy: Set<string>,
) {
  return [...periodNumbers].sort((a, b) => {
    const suffixA = `:${weekday}:${a}`;
    const suffixB = `:${weekday}:${b}`;
    let loadA = 0;
    let loadB = 0;
    for (const key of classBusy) {
      if (key.endsWith(suffixA)) loadA += 1;
      if (key.endsWith(suffixB)) loadB += 1;
    }
    return loadA - loadB || a - b;
  });
}

/** Each period is one bell slot — at most one subject per class per weekday×period. */
export function generateTimetableSchedule(
  input: GeneratorInput,
): GeneratorResult {
  const classBusy = new Set<string>();
  const teacherBusy = new Set<string>();
  const placed: GeneratorPlacement[] = [];
  const unplaced: GeneratorLesson[] = [];

  const canPlace = (
    lesson: GeneratorLesson,
    weekday: Weekday,
    periodNumber: number,
  ) => {
    const classKey = classSlotKey(
      lesson.gradeId,
      lesson.sectionId,
      weekday,
      periodNumber,
    );
    if (classBusy.has(classKey)) return false;
    if (lesson.teacherUserId) {
      const teacherKey = teacherSlotKey(
        lesson.teacherUserId,
        weekday,
        periodNumber,
      );
      if (teacherBusy.has(teacherKey)) return false;
    }
    return true;
  };

  /** Same subject cannot occupy the same period twice on one day (double = two different periods). */
  const subjectPeriodDay = new Set<string>();

  const canPlaceSubject = (
    lesson: GeneratorLesson,
    weekday: Weekday,
    periodNumber: number,
  ) => {
    if (!canPlace(lesson, weekday, periodNumber)) return false;
    const subjectKey = `${lesson.gradeId}:${lesson.sectionId ?? ''}:${lesson.subjectId}:${weekday}:${periodNumber}`;
    if (subjectPeriodDay.has(subjectKey)) return false;
    return true;
  };

  const occupy = (
    lesson: GeneratorLesson,
    weekday: Weekday,
    periodNumber: number,
  ) => {
    classBusy.add(
      classSlotKey(lesson.gradeId, lesson.sectionId, weekday, periodNumber),
    );
    subjectPeriodDay.add(
      `${lesson.gradeId}:${lesson.sectionId ?? ''}:${lesson.subjectId}:${weekday}:${periodNumber}`,
    );
    if (lesson.teacherUserId) {
      teacherBusy.add(
        teacherSlotKey(lesson.teacherUserId, weekday, periodNumber),
      );
    }
    placed.push({ ...lesson, weekday, periodNumber });
  };

  const singles = [...input.lessons];
  const subjectDays = new Set<string>();

  const teacherLoad = new Map<string, number>();
  for (const lesson of singles) {
    if (!lesson.teacherUserId) continue;
    teacherLoad.set(
      lesson.teacherUserId,
      (teacherLoad.get(lesson.teacherUserId) ?? 0) + 1,
    );
  }

  singles.sort((a, b) => {
    const loadA = a.teacherUserId ? (teacherLoad.get(a.teacherUserId) ?? 0) : 0;
    const loadB = b.teacherUserId ? (teacherLoad.get(b.teacherUserId) ?? 0) : 0;
    return loadB - loadA;
  });

  for (const lesson of singles) {
    let ok = false;
    const weekdayOrder = orderedWeekdaysForLesson(
      lesson,
      input.weekdays,
      classBusy,
      teacherBusy,
    );
    const openDays = weekdayOrder.filter(
      (weekday) => !subjectDays.has(`${lesson.classSubjectId}:${weekday}`),
    );
    const tryDays = openDays.length > 0 ? openDays : weekdayOrder;
    for (const weekday of tryDays) {
      for (const periodNumber of orderedPeriods(
        input.periodNumbers,
        weekday,
        classBusy,
      )) {
        if (canPlaceSubject(lesson, weekday, periodNumber)) {
          occupy(lesson, weekday, periodNumber);
          subjectDays.add(`${lesson.classSubjectId}:${weekday}`);
          ok = true;
          break;
        }
      }
      if (ok) break;
    }
    if (!ok) unplaced.push(lesson);
  }

  return { placed, unplaced };
}
