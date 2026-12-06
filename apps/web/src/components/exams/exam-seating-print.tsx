"use client";

import { useLocale } from "@/components/i18n/locale-provider";
import type { ExamSeatingPlan } from "@/lib/exam-schedule";

type Props = {
  plan: ExamSeatingPlan;
  schoolName?: string;
};

export function ExamSeatingPrint({ plan, schoolName }: Props) {
  const { t } = useLocale();
  const seated = plan.rooms.reduce((sum, room) => sum + (room.assignments?.length ?? 0), 0);

  return (
    <div className="ex-seat-print" id="ex-seat-print">
      <header className="ex-seat-print__intro no-print">
        <div>
          {schoolName ? <p className="ex-seat-print__school">{schoolName}</p> : null}
          <h2>{plan.title}</h2>
          {plan.notes ? <p className="ex-seat-print__notes">{plan.notes}</p> : null}
        </div>
        <p className="ex-seat-print__count">
          {t("examSeatingUi.studentsCount", { count: seated })}
        </p>
      </header>
      <div className="ex-seat-print__grid">
        {plan.rooms.map((room) => {
          const count = room.assignments?.length ?? 0;
          return (
            <section key={room.id} className="ex-seat-sheet">
              <header className="ex-seat-sheet__head">
                <div>
                  <h3 className="ex-seat-sheet__title">{room.name}</h3>
                  {room.roomRef ? (
                    <p className="ex-seat-sheet__meta">{room.roomRef}</p>
                  ) : null}
                  {room.invigilators?.length ? (
                    <p className="ex-seat-sheet__meta">
                      {Object.entries(
                        room.invigilators.reduce<Record<string, string[]>>((acc, row) => {
                          const day = row.examDate?.slice(0, 10) ?? "";
                          const name = `${row.user.firstName} ${row.user.lastName}`.trim();
                          acc[day] = [...(acc[day] ?? []), name];
                          return acc;
                        }, {}),
                      )
                        .map(([day, names]) =>
                          day
                            ? `${new Date(`${day}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}: ${names.join(", ")}`
                            : names.join(", "),
                        )
                        .join(" · ")}
                    </p>
                  ) : null}
                </div>
                <span className="ex-seat-sheet__count">
                  {t("examSeatingUi.studentsCount", { count })}
                </span>
              </header>
              {count === 0 ? (
                <p className="ex-seat-sheet__empty">{t("examSeatingUi.roomEmpty")}</p>
              ) : (
                <table className="ex-seat-sheet__table">
                  <thead>
                    <tr>
                      <th className="ex-seat-sheet__th ex-seat-sheet__th--no">
                        {t("examSeatingUi.colSeat")}
                      </th>
                      <th className="ex-seat-sheet__th">{t("examSeatingUi.colGrade")}</th>
                      <th className="ex-seat-sheet__th">{t("examSeatingUi.colSection")}</th>
                      <th className="ex-seat-sheet__th ex-seat-sheet__th--name">
                        {t("examSeatingUi.colName")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {(room.assignments ?? []).map((a) => (
                      <tr key={a.id}>
                        <td className="ex-seat-sheet__no">{a.seatNo}</td>
                        <td>{a.gradeLabel}</td>
                        <td>{a.sectionLabel || "—"}</td>
                        <td className="ex-seat-sheet__name">{a.studentName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
