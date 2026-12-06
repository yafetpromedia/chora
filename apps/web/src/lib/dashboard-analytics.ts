import { apiFetch } from "@/lib/api";

export type GradeAttendanceRow = {
  grade: string;
  rate: number;
  marked: number;
  enrolled: number;
  present: number;
  absent: number;
  sections: {
    section: string | null;
    label: string;
    rate: number;
    marked: number;
    enrolled: number;
    present: number;
    absent: number;
  }[];
};

export type AdminAnalyticsOverview = {
  attendanceToday: {
    rate: number | null;
    marked: number;
    present: number;
    absent: number;
    totalStudents: number;
  };
  staffAttendanceToday: {
    date: string;
    totalStaff: number;
    marked: number;
    unmarked: number;
    present: number;
    late: number;
    absent: number;
    onLeave: number;
  } | null;
  attendanceTrend: {
    date: string;
    weekday: string;
    rate: number | null;
    marked: number;
    present: number;
    absent: number;
  }[];
  gradeAttendance: GradeAttendanceRow[];
  enrollment: {
    students: number;
    teachers: number;
    parents: number;
    staff: number;
    admins: number;
    portalTotal: number;
  };
  finance: {
    collectedCents: number;
    outstandingCents: number;
    expectedCents: number;
    collectedThisMonthCents: number;
    paidStudents: number;
    unpaidStudents: number;
    overdueFeesCount: number;
    collectionRate: number;
    monthlyCollections?: { month: string; collectedCents: number }[];
    byFeeType?: { name: string; dueCents: number; collectedCents: number }[];
  } | null;
  insights: {
    mostAbsentGrade: { label: string; rate: number; marked: number } | null;
    mostPunctualGrade: { label: string; rate: number; marked: number } | null;
  };
};

export async function getAdminAnalytics() {
  return apiFetch<AdminAnalyticsOverview>("/dashboards/admin-analytics");
}
