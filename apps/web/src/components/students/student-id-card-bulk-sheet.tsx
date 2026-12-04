"use client";

import { StudentIdCardView } from "@/components/students/student-id-card";
import { chunk } from "@/lib/chunk";
import { mirrorForLongEdgeDuplex } from "@/lib/id-card-print";
import type { BulkPrintLayout } from "@/lib/student-card-print";
import type { StudentIdCard } from "@/lib/student-cards";

type Props = {
  cards: StudentIdCard[];
  perPage: BulkPrintLayout;
  duplex: boolean;
  qrMap: Map<string, string>;
  pageOffset?: number;
};

export function StudentIdCardBulkSheet({
  cards,
  perPage,
  duplex,
  qrMap,
  pageOffset = 0,
}: Props) {
  const per = perPage === "12" ? 12 : perPage === "10" ? 10 : perPage === "9" ? 9 : perPage === "8" ? 8 : 6;
  const columns = per === 12 || per === 9 ? 3 : 2;
  const pages = chunk(cards, per);

  return (
    <div className="sid-bulk-sheets">
      {pages.map((pageCards, pageIndex) => {
        const sheetNum = pageOffset + pageIndex + 1;
        const range =
          pageCards.length > 1
            ? `${pageCards[0]?.name} – ${pageCards[pageCards.length - 1]?.name}`
            : pageCards[0]?.name;
        const backs = mirrorForLongEdgeDuplex(pageCards, columns);
        return (
          <div key={`f-${sheetNum}`}>
            <section className="sid-bulk-sheet">
              <p className="sid-bulk-sheet__label">
                Front · sheet {sheetNum}
                <span className="sid-bulk-sheet__range">{range}</span>
              </p>
              <div className={`sid-bulk-grid sid-bulk-grid--${per}`}>
                {pageCards.map((card) => (
                  <div key={card.studentProfileId} className="sid-bulk-cell">
                    <StudentIdCardView
                      card={card}
                      variant="standard"
                      qrDataUrl={qrMap.get(card.studentProfileId)}
                    />
                  </div>
                ))}
              </div>
            </section>
            {duplex ? (
              <section className="sid-bulk-sheet">
                <p className="sid-bulk-sheet__label">
                  Back · sheet {sheetNum}
                  <span className="sid-bulk-sheet__range">Flip on the long edge</span>
                </p>
                <div className={`sid-bulk-grid sid-bulk-grid--${per}`}>
                  {backs.map((card, index) =>
                    card ? (
                      <div key={`b-${card.studentProfileId}`} className="sid-bulk-cell">
                        <StudentIdCardView
                          card={card}
                          variant="standard"
                          backOnly
                          qrDataUrl={qrMap.get(card.studentProfileId)}
                        />
                      </div>
                    ) : (
                      <div key={`empty-${sheetNum}-${index}`} className="sid-bulk-cell" />
                    ),
                  )}
                </div>
              </section>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
