"use client";

import { useState } from "react";
import { useLocale } from "@/components/i18n/locale-provider";
import {
  leaveWithoutRegistering,
  registerReturningStudent,
  type AwaitingRegistration,
} from "@/lib/academic-promotion";

type Props = {
  data: AwaitingRegistration;
  onChanged: () => void;
  onToast: (message: string, tone: "success" | "error") => void;
};

export function PromotionRegistration({ data, onChanged, onToast }: Props) {
  const { t } = useLocale();
  const [busyId, setBusyId] = useState<string | null>(null);

  function feeLabel(state: AwaitingRegistration["students"][number]["registration"]) {
    if (state === "paid") return t("adminPromotionUi.feePaid");
    if (state === "partial") return t("adminPromotionUi.feePartial");
    if (state === "unpaid") return t("adminPromotionUi.feeUnpaid");
    return t("adminPromotionUi.feeNone");
  }

  async function register(studentProfileId: string) {
    setBusyId(studentProfileId);
    try {
      await registerReturningStudent(studentProfileId, data.year.id);
      onToast(t("adminPromotionUi.registered"), "success");
      onChanged();
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : t("adminPromotionUi.promotionFailed"),
        "error",
      );
    } finally {
      setBusyId(null);
    }
  }

  async function leave(studentProfileId: string) {
    setBusyId(studentProfileId);
    try {
      await leaveWithoutRegistering(studentProfileId);
      window.open(
        `/admin/students/${studentProfileId}/history/print`,
        "_blank",
        "noopener",
      );
      onToast(t("adminPromotionUi.leftSchool"), "success");
      onChanged();
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : t("adminPromotionUi.promotionFailed"),
        "error",
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="att-admin-section">
      <h2 className="setup-panel-label">{t("adminPromotionUi.registrationTitle")}</h2>
      <p className="setup-hint">{t("adminPromotionUi.registrationLead")}</p>
      {data.students.length === 0 ? (
        <p className="setup-hint">{t("adminPromotionUi.noAwaiting")}</p>
      ) : (
        <table className="res-matrix">
          <thead>
            <tr>
              <th>{t("studentsUi.student")}</th>
              <th>{t("adminPromotionUi.currentClass")}</th>
              <th>{t("adminPromotionUi.nextClass")}</th>
              <th>{t("adminPromotionUi.fee")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.students.map((student) => (
              <tr key={student.studentProfileId}>
                <td>
                  {student.name}
                  {student.studentId ? ` · ${student.studentId}` : ""}
                </td>
                <td>
                  {student.currentGrade}
                  {student.currentSection ? ` ${student.currentSection}` : ""}
                </td>
                <td>
                  {student.nextGrade}
                  {student.nextSection ? ` ${student.nextSection}` : ""}
                </td>
                <td>{feeLabel(student.registration)}</td>
                <td className="promo-place__tools">
                  <button
                    type="button"
                    className="dash-copy-btn"
                    disabled={busyId === student.studentProfileId || student.registration !== "paid"}
                    onClick={() => void register(student.studentProfileId)}
                  >
                    {t("adminPromotionUi.registerStudent")}
                  </button>
                  <button
                    type="button"
                    className="dash-copy-btn"
                    disabled={busyId === student.studentProfileId}
                    onClick={() => void leave(student.studentProfileId)}
                  >
                    {t("adminPromotionUi.leavingPaper")}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
