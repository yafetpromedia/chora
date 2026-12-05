-- Exam-only roll. Separate from daily AttendanceRecord.
DO $$ BEGIN
  CREATE TYPE "ExamAttendanceStatus" AS ENUM ('PRESENT', 'ABSENT');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

CREATE TABLE IF NOT EXISTS "ExamAttendanceMark" (
    "id" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "slotId" TEXT NOT NULL,
    "studentProfileId" TEXT NOT NULL,
    "status" "ExamAttendanceStatus" NOT NULL,
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExamAttendanceMark_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ExamAttendanceMark_slotId_studentProfileId_key"
  ON "ExamAttendanceMark"("slotId", "studentProfileId");

CREATE INDEX IF NOT EXISTS "ExamAttendanceMark_schoolId_slotId_idx"
  ON "ExamAttendanceMark"("schoolId", "slotId");

CREATE INDEX IF NOT EXISTS "ExamAttendanceMark_studentProfileId_idx"
  ON "ExamAttendanceMark"("studentProfileId");

DO $$ BEGIN
  ALTER TABLE "ExamAttendanceMark"
    ADD CONSTRAINT "ExamAttendanceMark_slotId_fkey"
    FOREIGN KEY ("slotId") REFERENCES "ExamScheduleSlot"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "ExamAttendanceMark"
    ADD CONSTRAINT "ExamAttendanceMark_studentProfileId_fkey"
    FOREIGN KEY ("studentProfileId") REFERENCES "StudentProfile"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "ExamAttendanceMark"
    ADD CONSTRAINT "ExamAttendanceMark_recordedById_fkey"
    FOREIGN KEY ("recordedById") REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;
