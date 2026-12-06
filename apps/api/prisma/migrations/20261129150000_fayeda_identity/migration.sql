ALTER TABLE "User" ADD COLUMN "fayedaFan" TEXT;
ALTER TABLE "User" ADD COLUMN "fayedaFcn" TEXT;
ALTER TABLE "User" ADD COLUMN "fayedaVerifiedAt" TIMESTAMP(3);

ALTER TABLE "AdmissionApplication" ADD COLUMN "fan" TEXT;
ALTER TABLE "AdmissionApplication" ADD COLUMN "fcn" TEXT;
ALTER TABLE "AdmissionApplication" ADD COLUMN "fayedaVerifiedAt" TIMESTAMP(3);
ALTER TABLE "AdmissionApplication" ADD COLUMN "photoUrl" TEXT;

CREATE INDEX "User_schoolId_fayedaFan_idx" ON "User"("schoolId", "fayedaFan");
CREATE INDEX "AdmissionApplication_schoolId_fan_idx" ON "AdmissionApplication"("schoolId", "fan");
