"use client";

import { useEffect, useState } from "react";
import { useLocale } from "@/components/i18n/locale-provider";
import {
  getExamAttendanceOverview,
  getExamAttendanceRoster,
  type ExamAttendanceOverviewRoom,
  type ExamAttendanceStudent,
} from "@/lib/exam-schedule";

function formatDate(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return iso;
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function ExamAttendanceAdmin({ scheduleId }: { scheduleId: string }) {
  const { t } = useLocale();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [dates, setDates] = useState<{ examDate: string; isToday: boolean }[]>([]);
  const [examDate, setExamDate] = useState("");
  const [rooms, setRooms] = useState<ExamAttendanceOverviewRoom[]>([]);
  const [roomId, setRoomId] = useState("");
  const [rosterLoading, setRosterLoading] = useState(false);
  const [students, setStudents] = useState<ExamAttendanceStudent[]>([]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    void getExamAttendanceOverview(scheduleId)
      .then((row) => {
        if (cancelled) return;
        setDates(row.dates);
        setExamDate(row.examDate);
        setRooms(row.rooms);
      })
      .catch((err) => {
        if (cancelled) return;
        setRooms([]);
        setError(err instanceof Error ? err.message : t("adminExamDetailUi.attLoadFailed"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [scheduleId, t]);

  function loadOverview(nextDate: string) {
    setLoading(true);
    setError("");
    void getExamAttendanceOverview(scheduleId, nextDate)
      .then((row) => {
        setDates(row.dates);
        setExamDate(row.examDate);
        setRooms(row.rooms);
      })
      .catch((err) => {
        setRooms([]);
        setError(err instanceof Error ? err.message : t("adminExamDetailUi.attLoadFailed"));
      })
      .finally(() => setLoading(false));
  }

  function openRoom(nextRoomId: string, date: string) {
    setRoomId(nextRoomId);
    setRosterLoading(true);
    setError("");
    void getExamAttendanceRoster(scheduleId, nextRoomId, date)
      .then((row) => setStudents(row.students))
      .catch((err) => {
        setStudents([]);
        setError(err instanceof Error ? err.message : t("adminExamDetailUi.attLoadFailed"));
      })
      .finally(() => setRosterLoading(false));
  }

  const room = rooms.find((row) => row.roomId === roomId) ?? null;

  return (
    <section className="ex-roll no-print">
      <header className="ex-roll__head">
        <h2>{t("adminExamDetailUi.tabAttendance")}</h2>
        <p>{t("adminExamDetailUi.attLead")}</p>
      </header>
      {error ? <p className="ex-roll__error">{error}</p> : null}
      {loading ? (
        <p className="ex-roll__hint">{t("adminExamDetailUi.attLoading")}</p>
      ) : dates.length === 0 ? (
        <p className="ex-roll__hint">{t("adminExamDetailUi.attNoDay")}</p>
      ) : rooms.length === 0 ? (
        <p className="ex-roll__hint">{t("adminExamDetailUi.attEmpty")}</p>
      ) : room ? (
        <div className="ex-roll__sheet">
          <div className="ex-roll__sheet-bar">
            <button type="button" className="ex-roll__back" onClick={() => setRoomId("")}>
              {t("adminExamDetailUi.attBack")}
            </button>
            {rooms.length > 1 ? (
              <label className="ex-roll__date">
                <span>{t("adminExamDetailUi.attRoom")}</span>
                <select
                  value={room.roomId}
                  onChange={(e) => openRoom(e.target.value, examDate)}
                >
                  {rooms.map((row) => (
                    <option key={row.roomId} value={row.roomId}>
                      {row.roomRef ? `${row.name} · ${row.roomRef}` : row.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
          <h3>
            {room.name}
            {room.roomRef ? <span>{room.roomRef}</span> : null}
          </h3>
          <p className="ex-roll__hint">
            {t("adminExamDetailUi.attInvigilators")}:{" "}
            {room.invigilators.length
              ? room.invigilators.join(", ")
              : t("adminExamDetailUi.attNoInvigilators")}
          </p>
          {rosterLoading ? (
            <p className="ex-roll__hint">{t("adminExamDetailUi.attLoading")}</p>
          ) : (
            <ul className="ex-roll__list">
              {students.map((student) => (
                <li key={student.id} className="ex-roll__student">
                  <div className="ex-roll__who">
                    <strong>{student.name}</strong>
                    <span>
                      {[
                        t("adminExamDetailUi.attSeat", { n: student.seatNo }),
                        student.gradeLabel,
                        student.sectionLabel,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </div>
                  <span
                    className={`ex-roll__mark${
                      student.status === "present"
                        ? " ex-roll__mark--present"
                        : student.status === "absent"
                          ? " ex-roll__mark--absent"
                          : " ex-roll__mark--none"
                    }`}
                  >
                    {student.status === "present"
                      ? t("adminExamDetailUi.attPresent")
                      : student.status === "absent"
                        ? t("adminExamDetailUi.attAbsent")
                        : t("adminExamDetailUi.attUnmarked")}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <>
          <label className="ex-roll__date">
            <span>{t("adminExamDetailUi.attDay")}</span>
            <select
              value={examDate}
              onChange={(e) => {
                setExamDate(e.target.value);
                setRoomId("");
                loadOverview(e.target.value);
              }}
            >
              {dates.map((date) => (
                <option key={date.examDate} value={date.examDate}>
                  {date.isToday ? `${t("adminExamDetailUi.attToday")} · ` : ""}
                  {formatDate(date.examDate)}
                </option>
              ))}
            </select>
          </label>
          <ul className="ex-roll__sessions">
            {rooms.map((row) => (
              <li key={row.roomId}>
                <button
                  type="button"
                  className="ex-roll__session"
                  onClick={() => openRoom(row.roomId, examDate)}
                >
                  <span className="ex-roll__session-main">
                    <strong>{row.name}</strong>
                    <span>
                      {[
                        row.roomRef,
                        t("adminExamDetailUi.attStudents", { n: row.studentCount }),
                        row.invigilators.join(", ") || t("adminExamDetailUi.attNoInvigilators"),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    <span className="ex-roll__counts">
                      <span className="ex-roll__count ex-roll__count--present">
                        {t("adminExamDetailUi.attPresent")} {row.present}
                      </span>
                      <span className="ex-roll__count ex-roll__count--absent">
                        {t("adminExamDetailUi.attAbsent")} {row.absent}
                      </span>
                      <span className="ex-roll__count">
                        {t("adminExamDetailUi.attUnmarked")} {row.unmarked}
                      </span>
                    </span>
                  </span>
                  <span className="ex-roll__session-side">
                    <span>{t("adminExamDetailUi.attOpen")}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
