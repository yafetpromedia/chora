"use client";

import { useLocale } from "@/components/i18n/locale-provider";
import type { PromotionRosterGroup } from "@/lib/academic-promotion";

type Student = PromotionRosterGroup["students"][number];

type Props = {
  groups: PromotionRosterGroup[];
  choice: Record<string, string | null>;
  picked: string[];
  onChoice: (next: Record<string, string | null>) => void;
  onPicked: (ids: string[]) => void;
};

export function balanceByMark(students: Student[], sections: { id: string }[]) {
  const next: Record<string, string | null> = {};
  if (!sections.length) {
    for (const student of students) next[student.id] = null;
    return next;
  }
  const ordered = [...students].sort((a, b) => {
    const am = a.mark ?? -1;
    const bm = b.mark ?? -1;
    if (bm !== am) return bm - am;
    return a.name.localeCompare(b.name);
  });
  const count = sections.length;
  const assign = new Map<string, string>();
  ordered.forEach((student, index) => {
    const row = Math.floor(index / count);
    const col = index % count;
    const slot = row % 2 === 0 ? col : count - 1 - col;
    assign.set(student.id, sections[slot].id);
  });

  const sexOf = new Map(students.map((student) => [student.id, student.gender]));
  for (let pass = 0; pass < 8; pass += 1) {
    const buckets = sections.map((section) =>
      [...assign.entries()]
        .filter(([, sectionId]) => sectionId === section.id)
        .map(([id]) => id),
    );
    let swapped = false;
    for (let i = 0; i < sections.length && !swapped; i += 1) {
      for (let j = i + 1; j < sections.length; j += 1) {
        const males = (ids: string[]) =>
          ids.filter((id) => sexOf.get(id) === "MALE").length;
        const maleI = males(buckets[i]);
        const maleJ = males(buckets[j]);
        if (Math.abs(maleI - maleJ) < 2) continue;
        const heavy = maleI > maleJ ? buckets[i] : buckets[j];
        const light = maleI > maleJ ? buckets[j] : buckets[i];
        const heavySection = maleI > maleJ ? sections[i].id : sections[j].id;
        const lightSection = maleI > maleJ ? sections[j].id : sections[i].id;
        const boy = heavy.find((id) => sexOf.get(id) === "MALE");
        const girl = light.find((id) => sexOf.get(id) === "FEMALE");
        if (!boy || !girl) continue;
        assign.set(boy, lightSection);
        assign.set(girl, heavySection);
        swapped = true;
        break;
      }
    }
    if (!swapped) break;
  }

  for (const [id, sectionId] of assign) next[id] = sectionId;
  return next;
}

export function keepSectionLetter(students: Student[], sections: { id: string; name: string }[]) {
  const next: Record<string, string | null> = {};
  for (const student of students) {
    const match = sections.find(
      (section) =>
        student.fromSectionName &&
        section.name.toLowerCase() === student.fromSectionName.toLowerCase(),
    );
    next[student.id] = match?.id ?? null;
  }
  return next;
}

export function PromotionPlacement({
  groups,
  choice,
  picked,
  onChoice,
  onPicked,
}: Props) {
  const { t } = useLocale();

  function sexLabel(gender: Student["gender"]) {
    if (gender === "MALE") return t("studentsUi.male");
    if (gender === "FEMALE") return t("studentsUi.female");
    if (gender === "OTHER") return t("studentsUi.other");
    return "—";
  }

  function toggle(id: string) {
    if (picked.includes(id)) {
      onPicked(picked.filter((item) => item !== id));
      return;
    }
    onPicked(picked.length >= 2 ? [picked[1], id] : [...picked, id]);
  }

  function exchange() {
    if (picked.length !== 2) return;
    const [a, b] = picked;
    onChoice({
      ...choice,
      [a]: choice[b] ?? null,
      [b]: choice[a] ?? null,
    });
    onPicked([]);
  }

  return (
    <section className="att-admin-section">
      <h2 className="setup-panel-label">{t("adminPromotionUi.placeTitle")}</h2>
      <p className="setup-hint">{t("adminPromotionUi.placeLead")}</p>
      <div className="promo-place__tools">
        <button
          type="button"
          className="dash-copy-btn"
          onClick={() => {
            const next = { ...choice };
            for (const group of groups) {
              Object.assign(next, balanceByMark(group.students, group.sections));
            }
            onChoice(next);
          }}
        >
          {t("adminPromotionUi.balanceByMark")}
        </button>
        <button
          type="button"
          className="dash-copy-btn"
          onClick={() => {
            const next = { ...choice };
            for (const group of groups) {
              Object.assign(next, keepSectionLetter(group.students, group.sections));
            }
            onChoice(next);
          }}
        >
          {t("adminPromotionUi.keepSection")}
        </button>
        <button
          type="button"
          className="dash-copy-btn"
          disabled={picked.length !== 2}
          onClick={exchange}
        >
          {t("adminPromotionUi.exchange")}
        </button>
        <span className="setup-hint">{t("adminPromotionUi.exchangeHint")}</span>
      </div>

      {groups.map((group) => (
        <div key={group.fromGradeId} className="promo-place__grade">
          <h3 className="promo-place__grade-title">
            {group.fromGradeName} → {group.toGradeName}
          </h3>
          {group.students.length === 0 ? (
            <p className="setup-hint">{t("adminPromotionUi.noStudents")}</p>
          ) : group.sections.length === 0 ? (
            <p className="setup-hint">{t("adminPromotionUi.noSections")}</p>
          ) : (
            <table className="res-matrix">
              <thead>
                <tr>
                  <th />
                  <th>{t("studentsUi.student")}</th>
                  <th>{t("adminPromotionUi.mark")}</th>
                  <th>{t("adminPromotionUi.sex")}</th>
                  <th>{t("adminPromotionUi.fromSection")}</th>
                  <th>{t("adminPromotionUi.newSection")}</th>
                </tr>
              </thead>
              <tbody>
                {group.students.map((student) => (
                  <tr
                    key={student.id}
                    className={picked.includes(student.id) ? "promo-place__picked" : undefined}
                  >
                    <td>
                      <input
                        type="checkbox"
                        checked={picked.includes(student.id)}
                        onChange={() => toggle(student.id)}
                        aria-label={student.name}
                      />
                    </td>
                    <td>{student.name}</td>
                    <td>
                      {student.mark == null
                        ? t("adminPromotionUi.noMark")
                        : student.mark}
                    </td>
                    <td>{sexLabel(student.gender)}</td>
                    <td>{student.fromSectionName ?? "—"}</td>
                    <td>
                      <select
                        className="auth-input auth-input--login auth-input--login-plain"
                        value={choice[student.id] ?? ""}
                        onChange={(event) =>
                          onChoice({
                            ...choice,
                            [student.id]: event.target.value || null,
                          })
                        }
                      >
                        <option value="">{t("adminPromotionUi.unassigned")}</option>
                        {group.sections.map((section) => (
                          <option key={section.id} value={section.id}>
                            {section.name}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ))}
    </section>
  );
}
