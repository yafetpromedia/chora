"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { DashboardPage } from "@/components/dashboard/dashboard-page";
import { DashIcon } from "@/components/dashboard/dash-icons";
import { IdCardPngButton } from "@/components/id-cards/id-card-png-button";
import { TeacherIdCardView } from "@/components/teacher/teacher-id-card";
import {
  backfillTeacherCards,
  listTeacherIdCards,
  type TeacherIdCard,
} from "@/lib/teacher-cards";
import { AUTH_ROLE_KEY, AUTH_TOKEN_KEY, isSchoolWorkspaceRole } from "@/lib/auth";
import { AppToast } from "@/components/ui/app-toast";
import { useLocale } from "@/components/i18n/locale-provider";

export default function TeacherCardsPage() {
  const { t, tp, tn } = useLocale();
  const router = useRouter();
  const [cards, setCards] = useState<TeacherIdCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [previewBack, setPreviewBack] = useState(false);
  const [query, setQuery] = useState("");

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return cards;
    return cards.filter((card) =>
      [card.name, card.teacherId, card.cardCode, card.roleLabel].some((value) =>
        (value ?? "").toLowerCase().includes(q),
      ),
    );
  }, [cards, query]);

  async function load() {
    setLoading(true);
    setError("");
    try {
      setCards(await listTeacherIdCards());
    } catch (err) {
      setError(err instanceof Error ? err.message : t("adminStaffCardsPageUi.loadFailed"));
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
    void listTeacherIdCards()
      .then((list) => {
        if (!cancelled) setCards(list);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : t("adminStaffCardsPageUi.loadFailed"));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [router, t]);

  async function onBackfill() {
    setBusy(true);
    setMessage("");
    try {
      const result = await backfillTeacherCards();
      setMessage(
        t("adminStaffCardsPageUi.updated", {
          ids: result.idsUpdated,
          cards: result.cardsUpdated,
        }),
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("adminStaffCardsPageUi.backfillFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <DashboardPage role="admin" title={tp("Staff ID cards")}>
      <div className="idcards-page">
        <AppToast message={error} tone="error" onDismiss={() => setError("")} />
        <AppToast message={message} tone="success" onDismiss={() => setMessage("")} />

        <header className="idcards-head no-print">
          <div className="idcards-head__main">
            <Link href="/admin/teachers" className="idcards-back">
              <DashIcon name="chevron" className="dash-icon--xs" />
              {tn("Teachers")}
            </Link>
            <h2 className="idcards-title">{t("adminStaffCardsPageUi.title")}</h2>
            <p className="idcards-subtitle">{t("adminStaffCardsPageUi.subtitle")}</p>
          </div>
          <div className="idcards-head__aside">
            <p className="idcards-summary">
              <span>
                <strong>{loading ? "—" : shown.length.toLocaleString()}</strong>{" "}
                {t("adminStaffCardsPageUi.shown")}
              </span>
              {!loading && query.trim() && shown.length !== cards.length ? (
                <span>
                  <strong>{cards.length.toLocaleString()}</strong>
                </span>
              ) : null}
            </p>
            <div className="idcards-head__actions">
              <button
                type="button"
                className="idcards-btn idcards-btn--ghost"
                disabled={busy || loading}
                onClick={() => void onBackfill()}
              >
                {t("adminStaffCardsPageUi.generate")}
              </button>
              <Link
                href="/print/teacher-id-cards"
                className="idcards-btn idcards-btn--primary"
                target="_blank"
              >
                {t("adminStaffCardsPageUi.print")}
              </Link>
            </div>
          </div>
        </header>

        <div className="idcards-bar no-print">
          <label className="idcards-control idcards-control--grow">
            <span>{t("adminStaffCardsPageUi.search")}</span>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("adminStaffCardsPageUi.searchPlaceholder")}
            />
          </label>
          <label className="idcards-toggle">
            <input
              type="checkbox"
              checked={previewBack}
              onChange={(e) => setPreviewBack(e.target.checked)}
            />
            <span>{t("adminStaffCardsPageUi.showCardBack")}</span>
          </label>
          <button
            type="button"
            className="idcards-btn idcards-btn--ghost"
            onClick={() => void load()}
            disabled={loading}
          >
            {t("adminStaffCardsPageUi.refresh")}
          </button>
        </div>

        {loading ? (
          <p className="idcards-status">{t("adminStaffCardsPageUi.loadingCards")}</p>
        ) : error && cards.length === 0 ? null : cards.length === 0 ? (
          <p className="idcards-status">{t("adminStaffCardsPageUi.empty")}</p>
        ) : shown.length === 0 ? (
          <p className="idcards-status">{t("adminStaffCardsPageUi.emptySearch")}</p>
        ) : (
          <div className="idcards-preview-grid">
            {shown.map((card) => (
              <div key={card.userId} className="idcards-card">
                <TeacherIdCardView
                  card={card}
                  variant="standard"
                  showBack={previewBack}
                  className={previewBack ? "sid-wrap--print-duplex" : undefined}
                />
                <IdCardPngButton
                  name={card.name}
                  label={t("adminStaffCardsPageUi.downloadPng")}
                  busyLabel={t("adminStaffCardsPageUi.savingPng")}
                  onError={() => setError(t("adminStaffCardsPageUi.pngFailed"))}
                  renderCard={() => (
                    <TeacherIdCardView card={card} variant="standard" showBack />
                  )}
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </DashboardPage>
  );
}
