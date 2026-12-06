"use client";

import { FormEvent, useMemo, useState } from "react";
import type { GradeWithSections } from "@/lib/api";
import {
  updateAdmissionApplication,
  type AdmissionApplication,
} from "@/lib/admissions";
import { useLocale } from "@/components/i18n/locale-provider";

type Props = {
  application: AdmissionApplication;
  grades: GradeWithSections[];
  onClose: () => void;
  onSaved: () => void;
};

function dateInput(value: string | null) {
  if (!value) return "";
  return value.slice(0, 10);
}

export function AdmissionAssignDrawer({ application, grades, onClose, onSaved }: Props) {
  const { t } = useLocale();
  const [firstName, setFirstName] = useState(application.firstName);
  const [lastName, setLastName] = useState(application.lastName);
  const [middleName, setMiddleName] = useState(application.middleName ?? "");
  const [gender, setGender] = useState<string>(application.gender ?? "");
  const [dateOfBirth, setDateOfBirth] = useState(dateInput(application.dateOfBirth));
  const [phone, setPhone] = useState(application.phone ?? "");
  const [email, setEmail] = useState(application.email ?? "");
  const [fatherName, setFatherName] = useState(application.fatherName);
  const [fatherPhone, setFatherPhone] = useState(application.fatherPhone);
  const [motherName, setMotherName] = useState(application.motherName);
  const [motherPhone, setMotherPhone] = useState(application.motherPhone);
  const [notes, setNotes] = useState(application.notes ?? "");
  const [gradeId, setGradeId] = useState(
    application.placedGrade?.id ?? application.targetGrade?.id ?? grades[0]?.id ?? "",
  );
  const [sectionId, setSectionId] = useState(application.placedSection?.id ?? "");
  const [entranceScore, setEntranceScore] = useState(
    application.entranceScore != null ? String(application.entranceScore) : "",
  );
  const [interviewScore, setInterviewScore] = useState(
    application.interviewScore != null ? String(application.interviewScore) : "",
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const sections = useMemo(
    () => grades.find((grade) => grade.id === gradeId)?.sections ?? [],
    [grades, gradeId],
  );

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!firstName.trim() || !lastName.trim()) return;
    setLoading(true);
    setError("");
    try {
      await updateAdmissionApplication(application.id, {
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        middleName: middleName.trim(),
        gender: gender ? (gender as "MALE" | "FEMALE" | "OTHER") : undefined,
        dateOfBirth: dateOfBirth || undefined,
        phone: phone.trim(),
        email: email.trim(),
        fatherName: fatherName.trim(),
        fatherPhone: fatherPhone.trim(),
        motherName: motherName.trim(),
        motherPhone: motherPhone.trim(),
        notes: notes.trim(),
        targetGradeId: gradeId || undefined,
        entranceScore: entranceScore.trim() ? Number(entranceScore) : undefined,
        interviewScore: interviewScore.trim() ? Number(interviewScore) : undefined,
        ...(sectionId
          ? { placedGradeId: gradeId, placedSectionId: sectionId }
          : {}),
      });
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("admissionRegisterUi.registerFailed"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="adm-drawer-backdrop" onClick={onClose} role="presentation">
      <aside
        className="adm-drawer"
        role="dialog"
        aria-labelledby="adm-assign-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="adm-drawer__head">
          <div>
            <h2 id="adm-assign-title">{t("admissionsUi.assignTitle")}</h2>
            <p className="adm-drawer__sub">{t("admissionsUi.assignLead")}</p>
          </div>
          <button type="button" className="adm-drawer__close" onClick={onClose} aria-label={t("common.close")}>
            ×
          </button>
        </header>
        <form className="adm-drawer__form" onSubmit={(event) => void handleSubmit(event)}>
          {error ? (
            <div className="adm-alert adm-alert--err" role="alert">
              {error}
            </div>
          ) : null}

          <section className="adm-form-section">
            <h3>{t("admissionRegisterUi.sectionApplicant")}</h3>
            <div className="adm-form-grid">
              <label>
                {t("profile.firstName")}
                <input value={firstName} onChange={(e) => setFirstName(e.target.value)} required />
              </label>
              <label>
                {t("profile.lastName")}
                <input value={lastName} onChange={(e) => setLastName(e.target.value)} required />
              </label>
              <label>
                {t("admissionRegisterUi.middleName")}
                <input value={middleName} onChange={(e) => setMiddleName(e.target.value)} />
              </label>
              <label>
                {t("admissionRegisterUi.gender")}
                <select value={gender} onChange={(e) => setGender(e.target.value)}>
                  <option value="">{t("admissionRegisterUi.genderUnset")}</option>
                  <option value="MALE">{t("studentsUi.male")}</option>
                  <option value="FEMALE">{t("studentsUi.female")}</option>
                  <option value="OTHER">{t("studentsUi.other")}</option>
                </select>
              </label>
              <label>
                {t("admissionRegisterUi.dateOfBirth")}
                <input type="date" value={dateOfBirth} onChange={(e) => setDateOfBirth(e.target.value)} />
              </label>
              <label>
                {t("profile.phone")}
                <input value={phone} onChange={(e) => setPhone(e.target.value)} />
              </label>
              <label>
                {t("profile.email")}
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </label>
            </div>
          </section>

          <section className="adm-form-section">
            <h3>{t("admissionRegisterUi.sectionParents")}</h3>
            <div className="adm-form-grid">
              <label>
                {t("admissionRegisterUi.fatherName")}
                <input value={fatherName} onChange={(e) => setFatherName(e.target.value)} required />
              </label>
              <label>
                {t("admissionRegisterUi.fatherPhone")}
                <input value={fatherPhone} onChange={(e) => setFatherPhone(e.target.value)} required />
              </label>
              <label>
                {t("admissionRegisterUi.motherName")}
                <input value={motherName} onChange={(e) => setMotherName(e.target.value)} required />
              </label>
              <label>
                {t("admissionRegisterUi.motherPhone")}
                <input value={motherPhone} onChange={(e) => setMotherPhone(e.target.value)} required />
              </label>
            </div>
          </section>

          <section className="adm-form-section">
            <h3>{t("admissionRegisterUi.sectionIntake")}</h3>
            <div className="adm-form-grid">
              <label>
                {t("admissionRegisterUi.entranceScore")}
                <input
                  type="number"
                  min={0}
                  value={entranceScore}
                  onChange={(e) => setEntranceScore(e.target.value)}
                />
              </label>
              <label>
                {t("admissionRegisterUi.interviewScore")}
                <input
                  type="number"
                  min={0}
                  value={interviewScore}
                  onChange={(e) => setInterviewScore(e.target.value)}
                />
              </label>
              <label>
                {t("admissionsUi.assignGrade")}
                <select
                  value={gradeId}
                  onChange={(e) => {
                    setGradeId(e.target.value);
                    setSectionId("");
                  }}
                >
                  {grades.map((grade) => (
                    <option key={grade.id} value={grade.id}>
                      {grade.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t("admissionsUi.assignSectionField")}
                <select value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
                  <option value="">{t("admissionsUi.emptyDash")}</option>
                  {sections.map((section) => (
                    <option key={section.id} value={section.id}>
                      {section.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="adm-form-full">
                {t("admissionRegisterUi.notes")}
                <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
              </label>
            </div>
            {gradeId && sections.length === 0 ? (
              <p className="setup-hint">{t("admissionsUi.noSections")}</p>
            ) : null}
          </section>

          <footer className="adm-drawer__foot">
            <button type="button" className="adm-btn adm-btn--ghost" onClick={onClose}>
              {t("common.cancel")}
            </button>
            <button type="submit" className="adm-btn adm-btn--primary" disabled={loading}>
              {loading ? t("common.saving") : t("admissionsUi.saveChanges")}
            </button>
          </footer>
        </form>
      </aside>
    </div>
  );
}
