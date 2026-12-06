"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { DashboardPage } from "@/components/dashboard/dashboard-page";
import { DashIcon } from "@/components/dashboard/dash-icons";
import { IdCardPngButton } from "@/components/id-cards/id-card-png-button";
import { StudentIdCardView } from "@/components/students/student-id-card";
import { StudentIdCardPrintDialog } from "@/components/students/student-id-card-print-dialog";
import { listGrades } from "@/lib/school-setup";
import type { GradeWithSections } from "@/lib/api";
import { countStudentIdCards, listStudentIdCards } from "@/lib/student-cards";
import type { StudentIdCard } from "@/lib/student-cards";
import { AUTH_ROLE_KEY, AUTH_TOKEN_KEY, isSchoolWorkspaceRole } from "@/lib/auth";
import { AppToast } from "@/components/ui/app-toast";
import { useLocale } from "@/components/i18n/locale-provider";

export default function StudentCardsPage() {
  const { t, tp, tn } = useLocale();
  const router = useRouter();
  const [grades, setGrades] = useState<GradeWithSections[]>([]);
  const [gradeId, setGradeId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [cards, setCards] = useState<StudentIdCard[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [printOpen, setPrintOpen] = useState(false);
  const [previewBack, setPreviewBack] = useState(false);

  const selectedGrade = grades.find((g) => g.id === gradeId);

  function fetchCards() {
    return Promise.all([
      countStudentIdCards({
        gradeId: gradeId || undefined,
        sectionId: sectionId || undefined,
      }),
      listStudentIdCards({
        gradeId: gradeId || undefined,
        sectionId: sectionId || undefined,
      }),
    ]);
  }

  async function load() {
    setLoading(true);
    setError("");
    try {
      const [{ count }, page] = await fetchCards();
      setTotal(count);
      setCards(page);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("adminStudentCardsPageUi.loadFailed"));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (
      !localStorage.getItem(AUTH_TOKEN_KEY) ||
      !isSchoolWorkspaceRole(localStorage.getItem(AUTH_ROLE_KEY))
    ) {
      router.replace("/login");
      return;
    }
    let cancelled = false;
    void listGrades()
      .then((g) => {
        if (!cancelled) setGrades(g);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [router]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setError("");
      try {
        const [{ count }, page] = await fetchCards();
        if (cancelled) return;
        setTotal(count);
        setCards(page);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : t("adminStudentCardsPageUi.loadFailed"));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gradeId, sectionId]);

  return (
    <DashboardPage role="admin" title={tp("Student ID cards")}>
      <div className="idcards-page">
        <AppToast message={error} tone="error" onDismiss={() => setError("")} />

        <header className="idcards-head no-print">
          <div className="idcards-head__main">
            <Link href="/admin/students" className="idcards-back">
              <DashIcon name="chevron" className="dash-icon--xs" />
              {tn("Students")}
            </Link>
            <h2 className="idcards-title">{t("adminStudentCardsPageUi.title")}</h2>
            <p className="idcards-subtitle">{t("adminStudentCardsPageUi.subtitle")}</p>
          </div>
          <div className="idcards-head__aside">
            <p className="idcards-summary">
              <span>
                <strong>{loading ? "—" : cards.length.toLocaleString()}</strong>{" "}
                {t("adminStudentCardsPageUi.shown")}
              </span>
              {gradeId ? (
                <span>
                  <strong>
                    {selectedGrade?.name ?? t("adminStudentCardsPageUi.gradeFallback")}
                    {sectionId
                      ? ` · ${selectedGrade?.sections.find((s) => s.id === sectionId)?.name ?? ""}`
                      : ""}
                  </strong>{" "}
                  {t("adminStudentCardsPageUi.filter")}
                </span>
              ) : (
                <span>
                  <strong>{t("adminStudentCardsPageUi.allGrades")}</strong>
                </span>
              )}
            </p>
            <div className="idcards-head__actions">
              <Link href="/admin/attendance" className="idcards-btn idcards-btn--ghost">
                {t("adminStudentCardsPageUi.scanAttendance")}
              </Link>
              <button
                type="button"
                className="idcards-btn idcards-btn--primary"
                disabled={loading || total === 0}
                onClick={() => setPrintOpen(true)}
              >
                {t("adminStudentCardsPageUi.print")}
              </button>
            </div>
          </div>
        </header>

        <div className="idcards-bar no-print">
          <label className="idcards-control">
            <span>{t("adminStudentCardsPageUi.grade")}</span>
            <select
              value={gradeId}
              onChange={(e) => {
                setGradeId(e.target.value);
                setSectionId("");
              }}
            >
              <option value="">{t("adminStudentCardsPageUi.allGrades")}</option>
              {grades.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
          {selectedGrade && selectedGrade.sections.length > 0 ? (
            <label className="idcards-control">
              <span>{t("adminStudentCardsPageUi.section")}</span>
              <select
                value={sectionId}
                onChange={(e) => setSectionId(e.target.value)}
              >
                <option value="">{t("adminStudentCardsPageUi.allSections")}</option>
                {selectedGrade.sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="idcards-toggle">
            <input
              type="checkbox"
              checked={previewBack}
              onChange={(e) => setPreviewBack(e.target.checked)}
            />
            <span>{t("adminStudentCardsPageUi.showCardBack")}</span>
          </label>
          <button
            type="button"
            className="idcards-btn idcards-btn--ghost"
            onClick={() => void load()}
            disabled={loading}
          >
            {t("adminStudentCardsPageUi.refresh")}
          </button>
        </div>

        {loading ? (
          <p className="idcards-status">{t("adminStudentCardsPageUi.loadingCards")}</p>
        ) : error ? null : total === 0 ? (
          <p className="idcards-status">
            {gradeId
              ? t("adminStudentCardsPageUi.emptyClass")
              : t("adminStudentCardsPageUi.emptySchool")}
          </p>
        ) : (
          <div className="idcards-preview-grid">
            {cards.map((card) => (
              <div key={card.studentProfileId} className="idcards-card">
                <StudentIdCardView
                  card={card}
                  variant="standard"
                  showBack={previewBack}
                  className={previewBack ? "sid-wrap--print-duplex" : undefined}
                />
                <IdCardPngButton
                  name={card.name}
                  label={t("adminStudentCardsPageUi.downloadPng")}
                  busyLabel={t("adminStudentCardsPageUi.savingPng")}
                  onError={() => setError(t("adminStudentCardsPageUi.pngFailed"))}
                  renderCard={() => (
                    <StudentIdCardView card={card} variant="standard" showBack />
                  )}
                />
              </div>
            ))}
          </div>
        )}
      </div>

      <StudentIdCardPrintDialog
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        grades={grades}
        initialGradeId={gradeId}
        initialSectionId={sectionId}
      />
    </DashboardPage>
  );
}
