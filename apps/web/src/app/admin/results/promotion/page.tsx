"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { DashboardPage } from "@/components/dashboard/dashboard-page";
import {
  PromotionPlacement,
  balanceByMark,
} from "@/components/admin/promotion-placement";
import { PromotionRegistration } from "@/components/admin/promotion-registration";
import { AppConfirmDialog } from "@/components/ui/app-confirm-dialog";
import {
  executePromotion,
  getPromotionPreview,
  getPromotionRoster,
  listAwaitingRegistration,
  syncEnrollments,
  type AwaitingRegistration,
  type PromotionPreview,
  type PromotionRosterGroup,
} from "@/lib/academic-promotion";
import { listGrades } from "@/lib/school-setup";
import type { GradeWithSections } from "@/lib/api";
import { listAcademicYears, type AcademicYear } from "@/lib/results";
import { AUTH_ROLE_KEY, AUTH_TOKEN_KEY, isSchoolWorkspaceRole } from "@/lib/auth";
import { AppToast } from "@/components/ui/app-toast";
import { useLocale } from "@/components/i18n/locale-provider";

export default function YearPromotionPage() {
  const router = useRouter();
  const { t, tp } = useLocale();
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [fromYearId, setFromYearId] = useState("");
  const [toYearId, setToYearId] = useState("");
  const [grades, setGrades] = useState<GradeWithSections[]>([]);
  const [preview, setPreview] = useState<PromotionPreview | null>(null);
  const [mappings, setMappings] = useState<
    Record<string, string | null>
  >({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [groups, setGroups] = useState<PromotionRosterGroup[]>([]);
  const [choice, setChoice] = useState<Record<string, string | null>>({});
  const [picked, setPicked] = useState<string[]>([]);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [awaiting, setAwaiting] = useState<AwaitingRegistration | null>(null);

  useEffect(() => {
    if (
      !localStorage.getItem(AUTH_TOKEN_KEY) ||
      !isSchoolWorkspaceRole(localStorage.getItem(AUTH_ROLE_KEY))
    ) {
      router.replace("/login");
      return;
    }
    void Promise.all([listAcademicYears(), listGrades()])
      .then(([y, g]) => {
        setYears(y);
        setGrades(g);
        const current = y.find((x) => x.isCurrent) ?? y[0];
        if (current) setFromYearId(current.id);
      })
      .catch((err) =>
        setError(err instanceof Error ? err.message : t("adminPromotionUi.loadFailed")),
      )
      .finally(() => setLoading(false));
  }, [router]);

  useEffect(() => {
    if (!fromYearId) return;
    let cancelled = false;
    void (async () => {
      setError("");
      try {
        const p = await getPromotionPreview(fromYearId);
        if (cancelled) return;
        setPreview(p);
        if (p.suggestedToYear) setToYearId(p.suggestedToYear.id);
        else if (p.availableTargetYears[0]) {
          setToYearId(p.availableTargetYears[0].id);
        }
        const map: Record<string, string | null> = {};
        for (const m of p.mappings) {
          map[m.fromGradeId] = m.suggestedToGradeId;
        }
        setMappings(map);
      } catch (err) {
        if (!cancelled)
          setError(err instanceof Error ? err.message : t("adminPromotionUi.previewFailed"));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fromYearId]);

  const mappingKey = preview
    ? preview.mappings
        .map((m) => `${m.fromGradeId}:${mappings[m.fromGradeId] ?? ""}`)
        .join("|")
    : "";

  useEffect(() => {
    if (!preview || !fromYearId || !toYearId) {
      setGroups([]);
      return;
    }
    const active = preview.mappings
      .map((m) => ({
        fromGradeId: m.fromGradeId,
        toGradeId: mappings[m.fromGradeId] ?? null,
      }))
      .filter((m) => m.toGradeId);
    if (!active.length) {
      setGroups([]);
      setChoice({});
      return;
    }
    let cancelled = false;
    setRosterLoading(true);
    void getPromotionRoster({
      fromYearId,
      toYearId,
      mappings: active,
    })
      .then((roster) => {
        if (cancelled) return;
        setGroups(roster.groups);
        const next: Record<string, string | null> = {};
        for (const group of roster.groups) {
          Object.assign(next, balanceByMark(group.students, group.sections));
        }
        setChoice(next);
        setPicked([]);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : t("adminPromotionUi.previewFailed"));
        }
      })
      .finally(() => {
        if (!cancelled) setRosterLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fromYearId, toYearId, mappingKey]);

  useEffect(() => {
    if (!toYearId) {
      setAwaiting(null);
      return;
    }
    let cancelled = false;
    void listAwaitingRegistration(toYearId)
      .then((data) => {
        if (!cancelled) setAwaiting(data);
      })
      .catch(() => {
        if (!cancelled) setAwaiting(null);
      });
    return () => {
      cancelled = true;
    };
  }, [toYearId, success]);

  async function onSync() {
    setBusy(true);
    setError("");
    try {
      const res = await syncEnrollments();
      setSuccess(
        t("adminPromotionUi.syncSuccess", {
          count: res.synced,
          year: res.academicYearName ?? "",
        }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t("adminPromotionUi.syncFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function onPromote() {
    if (!preview || !toYearId) return;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const result = await executePromotion({
        fromYearId,
        toYearId,
        mappings: preview.mappings.map((m) => ({
          fromGradeId: m.fromGradeId,
          toGradeId: mappings[m.fromGradeId] ?? null,
        })),
        setToYearCurrent: true,
        placements: Object.entries(choice).map(([studentProfileId, sectionId]) => ({
          studentProfileId,
          sectionId,
        })),
      });
      setSuccess(result.message);
      const y = await listAcademicYears();
      setYears(y);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("adminPromotionUi.promotionFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <DashboardPage
      role="admin"
      title={tp("End-of-year promotion")}
    >
      <AppToast message={error} tone="error" onDismiss={() => setError("")} />
      <AppToast message={success} tone="success" onDismiss={() => setSuccess("")} />

      <section className="att-admin-section" style={{ borderTop: "none" }}>
        <h2 className="setup-panel-label">{t("adminPromotionUi.sectionBefore")}</h2>
        <button
          type="button"
          className="dash-copy-btn"
          disabled={busy}
          onClick={() => void onSync()}
        >
          {t("adminPromotionUi.syncBtn")}
        </button>
      </section>

      {loading ? (
        <p className="setup-hint">{t("common.loading")}</p>
      ) : (
        <>
          <div className="att-mark-toolbar">
            <div className="att-field">
              <span>{t("adminPromotionUi.closingYear")}</span>
              <select
                value={fromYearId}
                onChange={(e) => setFromYearId(e.target.value)}
              >
                {years.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.name}
                    {y.isCurrent ? t("adminPromotionUi.currentSuffix") : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="att-field">
              <span>{t("adminPromotionUi.promoteInto")}</span>
              <select value={toYearId} onChange={(e) => setToYearId(e.target.value)}>
                <option value="">{t("adminPromotionUi.selectYear")}</option>
                {(preview?.availableTargetYears ?? years.filter((y) => y.id !== fromYearId)).map(
                  (y) => (
                    <option key={y.id} value={y.id}>
                      {y.name}
                    </option>
                  ),
                )}
              </select>
            </div>
          </div>

          {preview ? (
            <>
              <table className="res-matrix">
                <thead>
                  <tr>
                    <th>{t("adminPromotionUi.thFromGrade")}</th>
                    <th>{t("adminPromotionUi.thStudents")}</th>
                    <th>{t("adminPromotionUi.thPromoteTo")}</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.mappings.map((m) => (
                    <tr key={m.fromGradeId}>
                      <td>{m.fromGradeName}</td>
                      <td>{m.studentCount}</td>
                      <td>
                        <select
                          className="auth-input auth-input--login auth-input--login-plain"
                          value={mappings[m.fromGradeId] ?? ""}
                          onChange={(e) =>
                            setMappings((prev) => ({
                              ...prev,
                              [m.fromGradeId]: e.target.value || null,
                            }))
                          }
                        >
                          <option value="">{t("adminPromotionUi.graduateLeave")}</option>
                          {grades.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.name}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rosterLoading ? (
                <p className="setup-hint">{t("adminPromotionUi.loadingRoster")}</p>
              ) : groups.length ? (
                <PromotionPlacement
                  groups={groups}
                  choice={choice}
                  picked={picked}
                  onChoice={setChoice}
                  onPicked={setPicked}
                />
              ) : null}
              {awaiting ? (
                <PromotionRegistration
                  data={awaiting}
                  onChanged={() => {
                    void listAwaitingRegistration(toYearId).then(setAwaiting);
                  }}
                  onToast={(message, tone) => {
                    if (tone === "error") setError(message);
                    else setSuccess(message);
                  }}
                />
              ) : null}
              <div className="setup-actions-row">
                <button
                  type="button"
                  className="auth-page-submit"
                  disabled={busy || !toYearId}
                  onClick={() => setConfirmOpen(true)}
                >
                  {busy ? t("adminPromotionUi.promoting") : t("adminPromotionUi.runPromotion")}
                </button>
              </div>
            </>
          ) : null}
        </>
      )}
      <AppConfirmDialog
        open={confirmOpen}
        title={t("adminPromotionUi.runPromotion")}
        message={t("adminPromotionUi.confirmPromote")}
        confirmLabel={t("adminPromotionUi.runPromotion")}
        cancelLabel={t("common.cancel")}
        tone="warning"
        busy={busy}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          setConfirmOpen(false);
          void onPromote();
        }}
      />
    </DashboardPage>
  );
}
