"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { TeacherIdCardView } from "@/components/teacher/teacher-id-card";
import { AUTH_TOKEN_KEY } from "@/lib/auth";
import { chunk } from "@/lib/chunk";
import { mirrorForLongEdgeDuplex, prepareAndPrint } from "@/lib/id-card-print";
import { listTeacherIdCards, type TeacherIdCard } from "@/lib/teacher-cards";
import { BRAND_NAME } from "@/lib/brand";
import { useLocale } from "@/components/i18n/locale-provider";

export default function PrintTeacherIdCardsPage() {
  const { t } = useLocale();
  const router = useRouter();
  const [cards, setCards] = useState<TeacherIdCard[]>([]);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!localStorage.getItem(AUTH_TOKEN_KEY)) {
      router.replace("/login");
      return;
    }
    void listTeacherIdCards()
      .then((rows) => {
        setCards(rows);
        setReady(true);
      })
      .catch((err) =>
        setError(err instanceof Error ? err.message : t("idCardPrintChromeUi.loadFailed")),
      );
  }, [router, t]);

  useEffect(() => {
    if (!ready || cards.length === 0) return;
    let cancelled = false;
    void prepareAndPrint(document.querySelector(".sid-print-page")).finally(() => {
      if (cancelled) return;
    });
    return () => {
      cancelled = true;
    };
  }, [ready, cards.length]);

  if (error) {
    return (
      <div className="sid-print-page sid-print-page--error">
        <p>{error}</p>
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="sid-print-page">
        <p className="sid-print-page__loading">{t("idCardPrintChromeUi.preparingFaculty")}</p>
      </div>
    );
  }

  if (cards.length === 0) {
    return (
      <div className="sid-print-page sid-print-page--error">
        <p>{t("idCardPrintChromeUi.noTeacherCards")}</p>
      </div>
    );
  }

  const pages = chunk(cards, 8);

  return (
    <div className="sid-print-page sid-print-page--bulk">
      <header className="sid-print-meta sid-print-meta--page no-print">
        <p className="sid-print-meta__brand">
          {t("idCardPrintChromeUi.facultyBulkPrint", { brand: BRAND_NAME })}
        </p>
        <p className="sid-print-meta__sub">
          {t("idCardPrintChromeUi.facultyBulkSub", { count: cards.length })}
        </p>
      </header>

      {pages.map((pageCards, pageIndex) => {
        const backs = mirrorForLongEdgeDuplex(pageCards, 2);
        const sheetNum = pageIndex + 1;
        return (
          <div key={`sheet-${sheetNum}`}>
            <section className="sid-bulk-sheet">
              <p className="sid-bulk-sheet__label">
                {t("idCardPrintChromeUi.front")} · {sheetNum}
              </p>
              <div className="sid-bulk-grid sid-bulk-grid--8">
                {pageCards.map((card) => (
                  <div key={card.userId} className="sid-bulk-cell">
                    <TeacherIdCardView card={card} variant="standard" showBack={false} />
                  </div>
                ))}
              </div>
            </section>
            <section className="sid-bulk-sheet">
              <p className="sid-bulk-sheet__label">
                {t("idCardPrintChromeUi.backSides")} · {sheetNum}
              </p>
              <div className="sid-bulk-grid sid-bulk-grid--8">
                {backs.map((card, index) =>
                  card ? (
                    <div key={`${card.userId}-back`} className="sid-bulk-cell">
                      <TeacherIdCardView card={card} variant="standard" backOnly />
                    </div>
                  ) : (
                    <div key={`empty-${sheetNum}-${index}`} className="sid-bulk-cell" />
                  ),
                )}
              </div>
            </section>
          </div>
        );
      })}
    </div>
  );
}