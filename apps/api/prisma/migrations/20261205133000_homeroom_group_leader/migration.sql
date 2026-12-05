ALTER TABLE "StudentProfile"
ADD COLUMN IF NOT EXISTS "homeroomGroupLeader" BOOLEAN NOT NULL DEFAULT false;
