ALTER TABLE "ExamRoomInvigilator" ADD COLUMN IF NOT EXISTS "examDate" DATE;

ALTER TABLE "ExamRoomInvigilator" DROP CONSTRAINT IF EXISTS "ExamRoomInvigilator_roomId_userId_key";
DROP INDEX IF EXISTS "ExamRoomInvigilator_roomId_userId_key";

INSERT INTO "ExamRoomInvigilator" ("id", "roomId", "schoolId", "userId", "examDate")
SELECT
  'inv_' || md5(i."id" || d."examDate"::text),
  i."roomId",
  i."schoolId",
  i."userId",
  d."examDate"
FROM "ExamRoomInvigilator" i
JOIN "ExamSeatingRoom" r ON r."id" = i."roomId"
JOIN "ExamSeatingPlan" p ON p."id" = r."planId"
JOIN "ExamScheduleDay" d ON d."scheduleId" = p."scheduleId" AND d."isStudyDay" = false
WHERE i."examDate" IS NULL
  AND NOT EXISTS (
    SELECT 1
    FROM "ExamRoomInvigilator" existing
    WHERE existing."roomId" = i."roomId"
      AND existing."userId" = i."userId"
      AND existing."examDate" = d."examDate"
  );

DELETE FROM "ExamRoomInvigilator" i
WHERE i."examDate" IS NULL
  AND EXISTS (
    SELECT 1
    FROM "ExamSeatingRoom" r
    JOIN "ExamSeatingPlan" p ON p."id" = r."planId"
    JOIN "ExamScheduleDay" d ON d."scheduleId" = p."scheduleId" AND d."isStudyDay" = false
    WHERE r."id" = i."roomId"
  );

CREATE UNIQUE INDEX IF NOT EXISTS "ExamRoomInvigilator_roomId_examDate_userId_key"
  ON "ExamRoomInvigilator" ("roomId", "examDate", "userId");

ALTER TABLE "ExamRoomInvigilator" ALTER COLUMN "examDate" SET NOT NULL;
