"use client";

import { useEffect, useMemo, useState } from "react";
import { useLocale } from "@/components/i18n/locale-provider";
import { AppToast } from "@/components/ui/app-toast";
import {
  getExamAttendance,
  listExamAttendance,
  saveExamAttendance,
  type ExamAttendanceDate,
  type ExamAttendanceRoom,
  type ExamAttendanceStudent,
} from "@/lib/exam-schedule";

type Mark = "present" | "absent" | null;

function formatDate(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return iso;
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function ExamAttendancePanel({ scheduleId }: { scheduleId: string }) {
  const { t } = useLocale();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [dates, setDates] = useState<ExamAttendanceDate[]>([]);
  const [rooms, setRooms] = useState<ExamAttendanceRoom[]>([]);
  const [roomId, setRoomId] = useState("");
  const [examDate, setExamDate] = useState("");
  const [rosterLoading, setRosterLoading] = useState(false);
  const [students, setStudents] = useState<ExamAttendanceStudent[]>([]);
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [toast, setToast] = useState("");
  const [toastTone, setToastTone] = useState<"success" | "error">("success");
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    setRoomId("");
    setStudents([]);
    setMarks({});
    void listExamAttendance(scheduleId)
      .then((row) => {
        if (cancelled) return;
        setDates(row.dates);
        setRooms(row.rooms);
        const today = row.dates.find((date) => date.isToday);
        setExamDate(today?.examDate ?? row.dates[0]?.examDate ?? "");
      })
      .catch((err) => {
        if (!cancelled) {
          setRooms([]);
          setDates([]);
          setError(err instanceof Error ? err.message : t("examPortalUi.errLoadSchedule"));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [scheduleId, t]);

  const room = rooms.find((row) => row.roomId === roomId) ?? null;

  function loadRoster(nextRoomId: string, nextDate: string) {
    if (!nextRoomId || !nextDate) return;
    setSaved(false);
    setError("");
    setRosterLoading(true);
    void getExamAttendance(scheduleId, nextRoomId, nextDate)
      .then((row) => {
        setStudents(row.students);
        const next: Record<string, Mark> = {};
        for (const student of row.students) next[student.id] = student.status;
        setMarks(next);
      })
      .catch((err) => {
        setStudents([]);
        setError(err instanceof Error ? err.message : t("examPortalUi.errLoadSchedule"));
      })
      .finally(() => setRosterLoading(false));
  }

  function openRoom(nextId: string) {
    const row = rooms.find((item) => item.roomId === nextId);
    const allowed = row?.assignedDates ?? [];
    const date = allowed.includes(examDate) ? examDate : allowed[0] ?? examDate;
    setRoomId(nextId);
    if (date !== examDate) setExamDate(date);
    loadRoster(nextId, date);
  }

  const unmarked = useMemo(
    () => students.some((student) => !marks[student.id]),
    [students, marks],
  );

  function setAll(status: Exclude<Mark, null>) {
    setSaved(false);
    setMarks((prev) => {
      const next = { ...prev };
      for (const student of students) next[student.id] = status;
      return next;
    });
  }

  function save() {
    if (!roomId || !examDate || unmarked || students.length === 0) return;
    setSaving(true);
    setSaved(false);
    setError("");
    void saveExamAttendance(
      scheduleId,
      roomId,
      examDate,
      students.map((student) => ({
        studentProfileId: student.id,
        status: marks[student.id] as "present" | "absent",
      })),
    )
      .then((row) => {
        setStudents(row.students);
        const next: Record<string, Mark> = {};
        for (const student of row.students) next[student.id] = student.status;
        setMarks(next);
        setSaved(true);
        setToastTone("success");
        setToast(t("examPortalUi.rollSaved"));
      })
      .catch((err) => {
        const message =
          err instanceof Error ? err.message : t("examPortalUi.rollSaveFailed");
        setError(message);
        setToastTone("error");
        setToast(message);
      })
      .finally(() => setSaving(false));
  }

  return (
    <section className="ex-roll no-print">
      <AppToast message={toast} tone={toastTone} onDismiss={() => setToast("")} />
      <header className="ex-roll__head">
        <div>
          <h2>{t("examPortalUi.rollTitle")}</h2>
          <p>{t("examPortalUi.rollLead")}</p>
        </div>
        <button
          type="button"
          className="ex-btn ex-btn--ghost"
          onClick={() => {
            setOpen((value) => !value);
            setRoomId("");
          }}
        >
          {open ? t("examPortalUi.rollClose") : t("examPortalUi.rollShow")}
        </button>
      </header>

      {open ? (
        <>
      {error ? <p className="ex-roll__error">{error}</p> : null}

      {loading ? (
        <p className="ex-roll__hint">{t("examPortalUi.rollLoading")}</p>
      ) : rooms.length === 0 ? (
        <p className="ex-roll__hint">{t("examPortalUi.rollEmpty")}</p>
      ) : room ? (
        <div className="ex-roll__sheet">
          <div className="ex-roll__sheet-bar">
          <button type="button" className="ex-roll__back" onClick={() => setRoomId("")}>
            {t("examPortalUi.rollBack")}
          </button>
          {rooms.length > 1 ? (
            <label className="ex-roll__date">
              <span>{t("examPortalUi.rollRoom")}</span>
              <select
                value={room.roomId}
                onChange={(e) => openRoom(e.target.value)}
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
          {dates.length > 0 ? (
            <label className="ex-roll__date">
              <span>{t("examPortalUi.rollPickDate")}</span>
              <select
                value={examDate}
                onChange={(e) => {
                  setExamDate(e.target.value);
                  loadRoster(room.roomId, e.target.value);
                }}
              >
                {(room.assignedDates?.length
                  ? dates.filter((date) => room.assignedDates?.includes(date.examDate))
                  : dates
                ).map((date) => (
                  <option key={date.examDate} value={date.examDate}>
                    {date.isToday ? `${t("examPortalUi.rollToday")} · ` : ""}
                    {formatDate(date.examDate)}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="ex-roll__hint">{t("examPortalUi.rollNoDay")}</p>
          )}

          {rosterLoading ? (
            <p className="ex-roll__hint">{t("examPortalUi.rollLoading")}</p>
          ) : students.length === 0 ? (
            <p className="ex-roll__hint">{t("examPortalUi.rollNoStudents")}</p>
          ) : (
            <>
              <div className="ex-roll__actions">
                <button type="button" className="ex-btn ex-btn--ghost" onClick={() => setAll("present")}>
                  {t("examPortalUi.rollAllPresent")}
                </button>
                <button type="button" className="ex-btn ex-btn--ghost" onClick={() => setAll("absent")}>
                  {t("examPortalUi.rollAllAbsent")}
                </button>
              </div>
              <ul className="ex-roll__list">
                {students.map((student) => {
                  const status = marks[student.id] ?? null;
                  return (
                    <li key={student.id} className="ex-roll__student">
                      <div className="ex-roll__who">
                        <strong>{student.name}</strong>
                        <span>
                          {[
                            t("examPortalUi.rollSeat", { n: student.seatNo }),
                            student.gradeLabel,
                            student.sectionLabel,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </div>
                      <div className="ex-roll__choices">
                        <button
                          type="button"
                          className={status === "present" ? "is-on is-present" : ""}
                          onClick={() => {
                            setSaved(false);
                            setMarks((prev) => ({ ...prev, [student.id]: "present" }));
                          }}
                        >
                          {t("examPortalUi.rollPresent")}
                        </button>
                        <button
                          type="button"
                          className={status === "absent" ? "is-on is-absent" : ""}
                          onClick={() => {
                            setSaved(false);
                            setMarks((prev) => ({ ...prev, [student.id]: "absent" }));
                          }}
                        >
                          {t("examPortalUi.rollAbsent")}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {unmarked ? <p className="ex-roll__hint">{t("examPortalUi.rollNeedAll")}</p> : null}
              {saved ? <p className="ex-roll__saved">{t("examPortalUi.rollSaved")}</p> : null}
              <button
                type="button"
                className="ex-btn ex-btn--primary ex-roll__save"
                disabled={saving || unmarked || !examDate}
                onClick={save}
              >
                {saving ? t("examPortalUi.rollSaving") : t("examPortalUi.rollSave")}
              </button>
            </>
          )}
        </div>
      ) : (
        <ul className="ex-roll__sessions">
          {rooms.map((row) => (
            <li key={row.roomId}>
              <button type="button" className="ex-roll__session" onClick={() => openRoom(row.roomId)}>
                <span className="ex-roll__session-main">
                  <strong>{row.name}</strong>
                  <span>
                    {[row.roomRef, t("examPortalUi.rollStudents", { n: row.studentCount })]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <span className="ex-roll__session-side">
                  <span>{t("examPortalUi.rollOpen")}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
        </>
      ) : null}
    </section>
  );
}
