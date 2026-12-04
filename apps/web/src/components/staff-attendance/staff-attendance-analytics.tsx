"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { GroupedColumnChart, MixDonut } from "@/components/finance/fee-charts";
import { useLocale } from "@/components/i18n/locale-provider";
import { AppToast } from "@/components/ui/app-toast";
import {
  STAFF_DEPARTMENT_LABELS,
  downloadStaffPayrollCsv,
  formatWorkedHours,
  getStaffAttendanceAnalytics,
  type StaffAttendanceAnalytics,
  type StaffDepartment,
} from "@/lib/staff-attendance";

function RankList({
  rows,
  emptyText,
  tone = "late",
}: {
  rows: { label: string; value: number; suffix: string }[];
  emptyText: string;
  tone?: "late" | "alert";
}) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  if (rows.length === 0) return <p className="fee-dash__empty">{emptyText}</p>;
  return (
    <ul className="fee-dash__mrr">
      {rows.map((row, index) => (
        <li key={`${tone}-${index}`}>
          <div className="fee-dash__bar-head">
            <span>{row.label}</span>
            <strong>
              {row.value} {row.suffix}
            </strong>
          </div>
          <div className="fee-dash__track">
            <span
              className={tone === "alert" ? "sa-rank-fill--alert" : "sa-rank-fill--late"}
              style={{ width: `${(row.value / max) * 100}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

function monthStart() {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1))
    .toISOString()
    .slice(0, 10);
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

export function StaffAttendanceAnalyticsPanel() {
  const { t, tn } = useLocale();
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(today);
  const [department, setDepartment] = useState<StaffDepartment | "">("");
  const [data, setData] = useState<StaffAttendanceAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      setData(
        await getStaffAttendanceAnalytics({
          from,
          to,
          department: department || undefined,
        }),
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("staffAttendanceAnalyticsUi.loadFailed"),
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async load()
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to, department]);

  const c = data?.counts;

  const trendWindow = useMemo(() => {
    const rows = data?.trend ?? [];
    const limited = rows.length > 14 ? rows.slice(-14) : rows;
    return { rows: limited, trimmed: rows.length > 14 };
  }, [data?.trend]);

  const trendPoints = useMemo(
    () =>
      trendWindow.rows.map((row) => ({
        label: String(Number(row.date.slice(8, 10))),
        a: row.present + row.late + (row.half_day ?? 0) + (row.excused ?? 0),
        b: row.absent,
      })),
    [trendWindow.rows],
  );

  const statusSegments = useMemo(() => {
    if (!c) return [];
    return [
      { key: "present", label: t("staffAttendanceAnalyticsUi.present"), value: c.present, color: "#0f766e" },
      { key: "late", label: t("staffAttendanceAnalyticsUi.late"), value: c.late, color: "#d97706" },
      { key: "absent", label: t("staffAttendanceAnalyticsUi.absent"), value: c.absent, color: "#dc2626" },
      { key: "leave", label: t("staffAttendanceAnalyticsUi.onLeave"), value: c.on_leave, color: "#2563eb" },
      { key: "half", label: t("staffAttendanceAnalyticsUi.halfDay"), value: c.half_day, color: "#7c3aed" },
      { key: "excused", label: t("staffAttendanceAnalyticsUi.excused"), value: c.excused, color: "#0d9488" },
    ].filter((row) => row.value > 0);
  }, [c, t]);

  const statLabels = {
    Rate: t("staffAttendanceAnalyticsUi.rate"),
    Present: t("staffAttendanceAnalyticsUi.present"),
    Late: t("staffAttendanceAnalyticsUi.late"),
    Absent: t("staffAttendanceAnalyticsUi.absent"),
    "On leave": t("staffAttendanceAnalyticsUi.onLeave"),
    "OT minutes": t("staffAttendanceAnalyticsUi.otMin"),
  } as const;

  return (
    <div className="sa-page">
      <AppToast message={error} tone="error" onDismiss={() => setError("")} />
      <AppToast message={toast} tone="success" onDismiss={() => setToast("")} />

      <header className="tch-v2__hero">
        <div className="tch-v2__hero-glow" aria-hidden />
        <div className="tch-v2__hero-inner">
          <div className="tch-v2__hero-main">
            <span className="tch-v2__chip">{t("staffAttendanceAnalyticsUi.chip")}</span>
            <h2 className="tch-v2__hero-title">{t("staffAttendanceAnalyticsUi.title")}</h2>
            <p className="tch-v2__hero-sub">
              {t("staffAttendanceAnalyticsUi.heroSub")}
              <Link
                href="/admin/staff-attendance"
                className="tch-v2__hero-link"
              >
                {tn("Staff Attendance")}
              </Link>
              .
            </p>
          </div>
          <div className="tch-v2__hero-stats">
            <div className="tch-v2__stat">
              <strong>
                {loading || data?.rate == null ? "—" : `${data.rate}%`}
              </strong>
              <span>{t("staffAttendanceAnalyticsUi.rate")}</span>
            </div>
            <div className="tch-v2__stat">
              <strong>{loading || c == null ? "—" : c.present}</strong>
              <span>{t("staffAttendanceAnalyticsUi.present")}</span>
            </div>
            <div className="tch-v2__stat">
              <strong>{loading || c == null ? "—" : c.absent}</strong>
              <span>{t("staffAttendanceAnalyticsUi.absent")}</span>
            </div>
            <div className="tch-v2__stat tch-v2__stat--accent">
              <strong>
                {loading || data == null ? "—" : data.overtimeMinutes}
              </strong>
              <span>{t("staffAttendanceAnalyticsUi.otMin")}</span>
            </div>
          </div>
        </div>
      </header>

      <div className="sa-hero__actions">
        <button
          type="button"
          className="sa-btn sa-btn--primary"
          onClick={() =>
            void downloadStaffPayrollCsv({
              from,
              to,
              department: department || undefined,
            })
              .then(() => setToast(t("staffAttendanceAnalyticsUi.exportOk")))
              .catch((err) =>
                setError(
                  err instanceof Error ? err.message : t("staffAttendanceAnalyticsUi.exportFailed"),
                ),
              )
          }
        >
          {t("staffAttendanceAnalyticsUi.exportPayroll")}
        </button>
      </div>

      <div className="sa-toolbar">
        <label className="sa-field">
          <span>{t("staffAttendanceAnalyticsUi.from")}</span>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="sa-field">
          <span>{t("staffAttendanceAnalyticsUi.to")}</span>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label className="sa-field">
          <span>{t("staffAttendanceAnalyticsUi.department")}</span>
          <select
            value={department}
            onChange={(e) =>
              setDepartment(e.target.value as StaffDepartment | "")
            }
          >
            <option value="">{t("common.all")}</option>
            {Object.entries(STAFF_DEPARTMENT_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="sa-stats">
        {(
          [
            ["Rate", data?.rate != null ? `${data.rate}%` : "—", "present"],
            ["Present", c?.present, "present"],
            ["Late", c?.late, "late"],
            ["Absent", c?.absent, "absent"],
            ["On leave", c?.on_leave, "leave"],
            ["OT minutes", data?.overtimeMinutes, "half"],
          ] as const
        ).map(([label, value, tone]) => (
          <div key={label} className={`sa-stat sa-stat--${tone}`}>
            <span className="sa-stat__label">{statLabels[label]}</span>
            <strong className="sa-stat__value">
              {loading || value == null ? "—" : value}
            </strong>
          </div>
        ))}
      </div>

      <p className="sa-hours-note">
        {t("staffAttendanceAnalyticsUi.hoursNote", {
          worked: formatWorkedHours(data?.workedMinutes ?? null),
          late: data?.lateMinutes ?? 0,
          leave: data?.leaveDays ?? 0,
        })}
      </p>

      {data ? (
        <section className="fee-dash" aria-label={t("staffAttendanceAnalyticsUi.title")}>
          <article className="fee-dash__card fee-dash__card--wide">
            <header className="fee-dash__head">
              <div>
                <h3>{t("staffAttendanceAnalyticsUi.trendTitle")}</h3>
                <p>
                  {trendWindow.trimmed
                    ? t("staffAttendanceAnalyticsUi.trendSubRecent", { count: trendWindow.rows.length })
                    : t("staffAttendanceAnalyticsUi.trendSub")}
                </p>
              </div>
              <div className="fee-dash__metric">
                <strong>{data.rate == null ? "—" : `${data.rate}%`}</strong>
                <span>{t("staffAttendanceAnalyticsUi.rate")}</span>
              </div>
            </header>
            <GroupedColumnChart
              points={trendPoints}
              ariaLabel={t("staffAttendanceAnalyticsUi.trendTitle")}
              emptyText={t("staffAttendanceAnalyticsUi.trendEmpty")}
              seriesA={t("staffAttendanceAnalyticsUi.cameIn")}
              seriesB={t("staffAttendanceAnalyticsUi.absent")}
            />
          </article>

          <article className="fee-dash__card">
            <header className="fee-dash__head">
              <div>
                <h3>{t("staffAttendanceAnalyticsUi.mixTitle")}</h3>
                <p>{t("staffAttendanceAnalyticsUi.mixSub")}</p>
              </div>
              <div className="fee-dash__metric">
                <strong>{data.markedRecords}</strong>
                <span>{t("staffAttendanceAnalyticsUi.marked")}</span>
              </div>
            </header>
            {statusSegments.length === 0 ? (
              <p className="fee-dash__empty">{t("staffAttendanceAnalyticsUi.trendEmpty")}</p>
            ) : (
              <MixDonut
                segments={statusSegments}
                center={data.rate == null ? "—" : `${data.rate}%`}
                caption={t("staffAttendanceAnalyticsUi.rate")}
              />
            )}
          </article>

          <article className="fee-dash__card">
            <header className="fee-dash__head">
              <div>
                <h3>{t("staffAttendanceAnalyticsUi.mostLateTitle")}</h3>
                <p>{t("staffAttendanceAnalyticsUi.minutesShort")}</p>
              </div>
            </header>
            <RankList
              rows={(data.mostLate ?? []).map((row) => ({
                label: row.name,
                value: row.lateMinutes,
                suffix: t("staffAttendanceAnalyticsUi.minutesShort"),
              }))}
              emptyText={t("staffAttendanceAnalyticsUi.mostLateEmpty")}
            />
            <h3 className="sa-rank-title">{t("staffAttendanceAnalyticsUi.mostAbsentTitle")}</h3>
            <RankList
              rows={(data.mostAbsent ?? []).map((row) => ({
                label: row.name,
                value: row.absent,
                suffix: t("staffAttendanceAnalyticsUi.daysShort"),
              }))}
              emptyText={t("staffAttendanceAnalyticsUi.mostAbsentEmpty")}
              tone="alert"
            />
          </article>
        </section>
      ) : null}
    </div>
  );
}