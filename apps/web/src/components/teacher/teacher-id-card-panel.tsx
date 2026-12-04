"use client";

import { useEffect, useRef, useState } from "react";
import { DashIcon } from "@/components/dashboard/dash-icons";
import { TeacherIdCardView } from "@/components/teacher/teacher-id-card";
import { TeacherIdCardModal } from "@/components/teacher/teacher-id-card-modal";
import { TeacherIdPhotoUpload } from "@/components/teacher/teacher-id-photo-upload";
import { downloadIdCardsPng } from "@/lib/id-card-png";
import { getMyTeacherIdCard, type TeacherIdCard } from "@/lib/teacher-cards";
import { useLocale } from "@/components/i18n/locale-provider";

export function TeacherIdCardPanel() {
  const { t } = useLocale();
  const [card, setCard] = useState<TeacherIdCard | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [previewBack, setPreviewBack] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [savingPng, setSavingPng] = useState(false);
  const [pngError, setPngError] = useState("");
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void getMyTeacherIdCard()
      .then(setCard)
      .catch((err) =>
        setError(err instanceof Error ? err.message : t("idCardPortal.loadFailed")),
      )
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="tid-loading">
        <div className="tid-loading__spinner" aria-hidden />
        <p>{t("idCardPortal.loadingStaffId")}</p>
      </div>
    );
  }

  if (error) {
    return (
      <p className="tid-alert tid-alert--error">
        {error}. {t("idCardPortal.errorPersist")}
      </p>
    );
  }

  if (!card) return null;

  const displayId = card.teacherId ?? card.cardCode;
  const initials = card.name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="tid-page sid-portal sid-staff">
      <header className="sid-staff__hero">
        <div className="sid-staff__who">
          <div className="sid-staff__avatar" aria-hidden>
            {card.photoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={card.photoUrl} alt="" />
            ) : (
              initials
            )}
          </div>
          <div className="sid-staff__identity">
            <p className="sid-staff__eyebrow">{t("idCardPortal.staffIdChip")}</p>
            <h2 className="sid-staff__name">{card.name}</h2>
            <p className="sid-staff__sub">
              {[
                card.homeroom,
                t("idCardPortal.validThrough", { date: card.validThrough }),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
        </div>
        <span className="sid-staff__role">{card.roleLabel}</span>
      </header>

      <section className="sid-staff__facts" aria-label={t("idCardPortal.staffIdLabel")}>
        <article>
          <strong>{displayId}</strong>
          <span>{t("idCardPortal.staffIdLabel")}</span>
        </article>
        <article>
          <strong>{card.cardCode}</strong>
          <span>{t("idCardPortal.cardCode")}</span>
        </article>
        <article>
          <strong>{card.academicYear}</strong>
          <span>{t("idCardPortal.academicYear")}</span>
        </article>
      </section>

      <TeacherIdPhotoUpload
        photoUrl={card.photoUrl}
        pendingPhotoUrl={card.pendingPhotoUrl}
        photoReviewStatus={card.photoReviewStatus}
        photoReviewNote={card.photoReviewNote}
        onUpdated={(next) =>
          setCard((prev) =>
            prev
              ? {
                  ...prev,
                  photoUrl: next.photoUrl,
                  pendingPhotoUrl: next.pendingPhotoUrl,
                  photoReviewStatus: next.photoReviewStatus,
                  photoReviewNote: next.photoReviewNote,
                  hasPendingPhoto: next.hasPendingPhoto,
                }
              : prev,
          )
        }
      />

      <div className="sid-portal__tips no-print">
        <article className="sid-portal__tip">
          <span className="sid-portal__tip-icon" aria-hidden>
            <DashIcon name="attendance" className="dash-icon--sm" />
          </span>
          <div>
            <strong>{t("idCardPortal.tipGateCampusTitle")}</strong>
            <p>{t("idCardPortal.tipGateCampusStaff")}</p>
          </div>
        </article>
        <article className="sid-portal__tip">
          <span className="sid-portal__tip-icon" aria-hidden>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="18" height="18">
              <rect x="3" y="3" width="7" height="7" />
              <rect x="14" y="3" width="7" height="7" />
              <rect x="3" y="14" width="7" height="7" />
              <path d="M14 14h.01M17 14h.01M20 14h.01M14 17h.01M17 17h.01M20 17h.01M14 20h.01M17 20h.01M20 20h.01" />
            </svg>
          </span>
          <div>
            <strong>{t("idCardPortal.tipAccessScanTitle")}</strong>
            <p>{t("idCardPortal.tipAccessScanStaff")}</p>
          </div>
        </article>
        <article className="sid-portal__tip">
          <span className="sid-portal__tip-icon" aria-hidden>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="18" height="18">
              <polyline points="6 9 6 2 18 2 18 9" />
              <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
              <rect x="6" y="14" width="12" height="8" />
            </svg>
          </span>
          <div>
            <strong>{t("idCardPortal.tipPrintTitle")}</strong>
            <p>{t("idCardPortal.tipPrintBody")}</p>
          </div>
        </article>
      </div>

      <section className="tid-card tid-card--preview">
        <div className="sid-staff__preview-head">
          <div>
            <h3 className="tid-card__title">{t("idCardPortal.yourStaffId")}</h3>
            <p className="tid-card__sub">{t("idCardPortal.staffIdSub")}</p>
          </div>
          <span className="tid-card__badge">
            {previewBack ? t("idCardPortal.frontBack") : t("idCardPortal.frontOnly")}
          </span>
        </div>
        <div className="sid-staff__toolbar no-print">
          <label className="tid-toggle">
            <input
              type="checkbox"
              checked={previewBack}
              onChange={(e) => setPreviewBack(e.target.checked)}
            />
            <span className="tid-toggle__track" aria-hidden />
            <span className="tid-toggle__label">{t("idCardPortal.showBack")}</span>
          </label>
          <div className="sid-portal__action-btns">
            <button
              type="button"
              className="tid-btn tid-btn--ghost"
              onClick={() => setModalOpen(true)}
            >
              {t("idCardPortal.fullView")}
            </button>
            <button
              type="button"
              className="tid-btn tid-btn--ghost"
              disabled={savingPng}
              onClick={() => {
                const stage = stageRef.current;
                if (!stage) return;
                setSavingPng(true);
                setPngError("");
                void downloadIdCardsPng(stage, card.name)
                  .catch(() => setPngError(t("idCardPortal.pngFailed")))
                  .finally(() => setSavingPng(false));
              }}
            >
              {savingPng ? t("idCardPortal.savingPng") : t("idCardPortal.downloadPng")}
            </button>
            <button
              type="button"
              className="tid-btn tid-btn--primary"
              onClick={() =>
                window.open("/print/teacher-id-card?me=1&duplex=1", "_blank")
              }
            >
              {t("idCardPortal.openPrintView")}
            </button>
          </div>
        </div>
        {pngError ? <p className="tid-alert tid-alert--error">{pngError}</p> : null}
        <div className="tid-preview-stage sid-portal__stage" ref={stageRef}>
          <TeacherIdCardView
            card={card}
            showBack={previewBack}
            className={previewBack ? "sid-wrap--duplex" : undefined}
          />
        </div>
      </section>

      <p className="tid-footnote no-print">{t("idCardPortal.footnote")}</p>

      {modalOpen ? (
        <TeacherIdCardModal
          card={card}
          me
          onClose={() => setModalOpen(false)}
          showBack
          downloadHint
        />
      ) : null}
    </div>
  );
}
