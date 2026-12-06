CREATE TABLE IF NOT EXISTS "ExamRoomInvigilator" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "ExamRoomInvigilator_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ExamRoomInvigilator_roomId_userId_key"
  ON "ExamRoomInvigilator"("roomId", "userId");
CREATE INDEX IF NOT EXISTS "ExamRoomInvigilator_schoolId_userId_idx"
  ON "ExamRoomInvigilator"("schoolId", "userId");

CREATE TABLE IF NOT EXISTS "ExamRoomAttendance" (
    "id" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "examDate" DATE NOT NULL,
    "studentProfileId" TEXT NOT NULL,
    "status" "ExamAttendanceStatus" NOT NULL,
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExamRoomAttendance_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ExamRoomAttendance_roomId_examDate_studentProfileId_key"
  ON "ExamRoomAttendance"("roomId", "examDate", "studentProfileId");
CREATE INDEX IF NOT EXISTS "ExamRoomAttendance_schoolId_roomId_examDate_idx"
  ON "ExamRoomAttendance"("schoolId", "roomId", "examDate");
CREATE INDEX IF NOT EXISTS "ExamRoomAttendance_studentProfileId_idx"
  ON "ExamRoomAttendance"("studentProfileId");

DO $$ BEGIN
  ALTER TABLE "ExamRoomInvigilator"
    ADD CONSTRAINT "ExamRoomInvigilator_roomId_fkey"
    FOREIGN KEY ("roomId") REFERENCES "ExamSeatingRoom"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  ALTER TABLE "ExamRoomInvigilator"
    ADD CONSTRAINT "ExamRoomInvigilator_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  ALTER TABLE "ExamRoomAttendance"
    ADD CONSTRAINT "ExamRoomAttendance_roomId_fkey"
    FOREIGN KEY ("roomId") REFERENCES "ExamSeatingRoom"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  ALTER TABLE "ExamRoomAttendance"
    ADD CONSTRAINT "ExamRoomAttendance_studentProfileId_fkey"
    FOREIGN KEY ("studentProfileId") REFERENCES "StudentProfile"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  ALTER TABLE "ExamRoomAttendance"
    ADD CONSTRAINT "ExamRoomAttendance_recordedById_fkey"
    FOREIGN KEY ("recordedById") REFERENCES "User"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;
