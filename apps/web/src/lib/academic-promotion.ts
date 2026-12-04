import { apiFetch, apiPost } from "@/lib/api";

export type PromotionPreview = {
  fromYear: {
    id: string;
    name: string;
    isCurrent: boolean;
    enrollmentRecords: number;
  };
  suggestedToYear: { id: string; name: string } | null;
  availableTargetYears: { id: string; name: string; isCurrent: boolean }[];
  mappings: {
    fromGradeId: string;
    fromGradeName: string;
    studentCount: number;
    suggestedToGradeId: string | null;
    suggestedToGradeName: string;
  }[];
  totalStudents: number;
};

export type PromotionResult = {
  promoted: number;
  graduated: number;
  skipped: number;
  fromYearId: string;
  toYearId: string;
  message: string;
};

export async function getPromotionPreview(fromYearId: string) {
  return apiFetch<PromotionPreview>(
    `/results/promotion/preview?fromYearId=${fromYearId}`,
  );
}

export type PromotionRosterGroup = {
  fromGradeId: string;
  fromGradeName: string;
  toGradeId: string;
  toGradeName: string;
  sections: { id: string; name: string }[];
  students: {
    id: string;
    name: string;
    gender: "MALE" | "FEMALE" | "OTHER" | null;
    fromSectionName: string | null;
    mark: number | null;
  }[];
};

export async function getPromotionRoster(body: {
  fromYearId: string;
  toYearId: string;
  mappings: { fromGradeId: string; toGradeId?: string | null }[];
}) {
  return apiPost<{ groups: PromotionRosterGroup[] }>(
    "/results/promotion/roster",
    body,
  );
}

export async function executePromotion(body: {
  fromYearId: string;
  toYearId: string;
  mappings: { fromGradeId: string; toGradeId?: string | null }[];
  placements?: { studentProfileId: string; sectionId?: string | null }[];
  setToYearCurrent?: boolean;
}) {
  return apiPost<PromotionResult>("/results/promotion/execute", body);
}

export type AwaitingRegistration = {
  year: { id: string; name: string };
  students: {
    studentProfileId: string;
    name: string;
    studentId: string | null;
    currentGrade: string;
    currentSection: string | null;
    nextGrade: string;
    nextSection: string | null;
    registration: "none" | "unpaid" | "partial" | "paid";
  }[];
};

export async function listAwaitingRegistration(yearId: string) {
  return apiFetch<AwaitingRegistration>(
    `/results/promotion/awaiting?yearId=${yearId}`,
  );
}

export async function registerReturningStudent(
  studentProfileId: string,
  academicYearId: string,
) {
  return apiPost<{ registered: boolean }>("/results/promotion/register", {
    studentProfileId,
    academicYearId,
  });
}

export async function leaveWithoutRegistering(studentProfileId: string) {
  return apiPost<{ studentProfileId: string; status: string }>(
    "/results/promotion/leave",
    { studentProfileId },
  );
}

export async function syncEnrollments() {
  return apiPost<{ synced: number; academicYearName?: string }>(
    "/results/enrollments/sync",
    {},
  );
}
