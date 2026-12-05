"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { DashIcon } from "@/components/dashboard/dash-icons";
import { useLocale } from "@/components/i18n/locale-provider";
import { AppToast } from "@/components/ui/app-toast";
import {
  autoAssignHomeroomGroups,
  createHomeroomGroupName,
  deleteHomeroomGroupName,
  listMyHomeroomStudents,
  renameHomeroomGroupName,
  setHomeroomStudentGroup,
  setHomeroomGroupLeader,
  setHomeroomStudentGroups,
  type HomeroomStudent,
  type HomeroomStudentsPayload,
} from "@/lib/teachers";

type SortKey = "name" | "attendance" | "results" | "classwork";

export function MyStudentsPanel() {
  const { t } = useLocale();
  const [data, setData] = useState<HomeroomStudentsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [groupFilter, setGroupFilter] = useState<string>("all");
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [flash, setFlash] = useState("");
  const [selected, setSelected] = useState<HomeroomStudent | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [groupName, setGroupName] = useState("");
  const [groupBusy, setGroupBusy] = useState(false);
  const [editingGroup, setEditingGroup] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [pendingAuto, setPendingAuto] = useState(false);
  const [narrow, setNarrow] = useState(false);

  async function reload() {
    setLoading(true);
    setError("");
    try {
      const payload = await listMyHomeroomStudents();
      setData(payload);
      setChecked((prev) => {
        const ids = new Set(payload.students.map((s) => s.studentProfileId));
        return new Set([...prev].filter((id) => ids.has(id)));
      });
      setSelected((prev) => {
        if (!prev) return null;
        return (
          payload.students.find(
            (s) => s.studentProfileId === prev.studentProfileId,
          ) ?? null
        );
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("teacherMyStudents.loadFailed"),
      );
      setData(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 979px)");
    const apply = () => setNarrow(query.matches);
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    if (!selected || !narrow) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelected(null);
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [selected, narrow]);

  const filtered = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    const rows = data.students.filter((s) => {
      if (groupFilter === "ungrouped" && s.group) return false;
      if (
        groupFilter !== "all" &&
        groupFilter !== "ungrouped" &&
        s.group !== groupFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        (s.studentId ?? "").toLowerCase().includes(q) ||
        (s.group ?? "").toLowerCase().includes(q) ||
        (s.phone ?? "").includes(q)
      );
    });

    const sorted = [...rows];
    sorted.sort((a, b) => {
      if (sortKey === "attendance") {
        return (b.attendance.rate ?? -1) - (a.attendance.rate ?? -1);
      }
      if (sortKey === "results") {
        return (
          (b.results.averagePercent ?? -1) - (a.results.averagePercent ?? -1)
        );
      }
      if (sortKey === "classwork") {
        return b.classwork.submitted - a.classwork.submitted;
      }
      return a.name.localeCompare(b.name);
    });
    return sorted;
  }, [data, query, groupFilter, sortKey]);

  async function assignGroup(student: HomeroomStudent, group: string | null) {
    setBusyId(student.studentProfileId);
    try {
      await setHomeroomStudentGroup(student.studentProfileId, group);
      setFlash(
        group
          ? t("teacherMyStudents.groupAssigned", { name: student.name, group })
          : t("teacherMyStudents.groupRemoved", { name: student.name }),
      );
      await reload();
    } catch (err) {
      setFlash(
        err instanceof Error
          ? err.message
          : t("teacherMyStudents.groupUpdateFailed"),
      );
    } finally {
      setBusyId(null);
    }
  }

  function toggleChecked(id: string) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAllVisible() {
    setChecked((prev) => {
      const ids = filtered.map((s) => s.studentProfileId);
      const allOn = ids.length > 0 && ids.every((id) => prev.has(id));
      const next = new Set(prev);
      if (allOn) ids.forEach((id) => next.delete(id));
      else ids.forEach((id) => next.add(id));
      return next;
    });
  }

  async function assignMany(group: string | null) {
    const ids = [...checked];
    if (!ids.length) {
      setFlash(t("teacherMyStudents.pickStudents"));
      return;
    }
    const name = group?.trim() ?? "";
    if (group !== null && !name) return;
    setGroupBusy(true);
    try {
      await setHomeroomStudentGroups(ids, group === null ? null : name);
      setFlash(
        group === null
          ? t("teacherMyStudents.groupClearedMany", { count: ids.length })
          : t("teacherMyStudents.groupCreated", {
              count: ids.length,
              group: name,
            }),
      );
      setChecked(new Set());
      if (name) {
        setGroupName("");
        setGroupFilter(name);
      }
      await reload();
    } catch (err) {
      setFlash(
        err instanceof Error
          ? err.message
          : t("teacherMyStudents.groupUpdateFailed"),
      );
    } finally {
      setGroupBusy(false);
    }
  }

  async function addGroup(nameRaw: string) {
    const name = nameRaw.trim();
    if (!name) return;
    setGroupBusy(true);
    try {
      await createHomeroomGroupName(name);
      const ids = [...checked];
      if (ids.length) await setHomeroomStudentGroups(ids, name);
      setFlash(t("teacherMyStudents.groupAdded", { group: name }));
      setGroupName("");
      setChecked(new Set());
      setGroupFilter(name);
      setEditingGroup(null);
      setPendingDelete(null);
      await reload();
    } catch (err) {
      setFlash(
        err instanceof Error
          ? err.message
          : t("teacherMyStudents.groupUpdateFailed"),
      );
    } finally {
      setGroupBusy(false);
    }
  }

  async function renameGroup(from: string) {
    const next = editDraft.trim();
    if (!next || next.toLowerCase() === from.toLowerCase()) {
      setEditingGroup(null);
      return;
    }
    setGroupBusy(true);
    try {
      await renameHomeroomGroupName(from, next);
      setFlash(t("teacherMyStudents.groupRenamed", { group: next }));
      if (groupFilter === from) setGroupFilter(next);
      setEditingGroup(null);
      await reload();
    } catch (err) {
      setFlash(
        err instanceof Error
          ? err.message
          : t("teacherMyStudents.groupUpdateFailed"),
      );
    } finally {
      setGroupBusy(false);
    }
  }

  async function removeGroup(name: string) {
    if (pendingDelete !== name) {
      setPendingDelete(name);
      return;
    }
    setGroupBusy(true);
    try {
      await deleteHomeroomGroupName(name);
      setFlash(t("teacherMyStudents.groupDeleted", { group: name }));
      if (groupFilter === name) setGroupFilter("all");
      setPendingDelete(null);
      await reload();
    } catch (err) {
      setFlash(
        err instanceof Error
          ? err.message
          : t("teacherMyStudents.groupUpdateFailed"),
      );
    } finally {
      setGroupBusy(false);
    }
  }

  async function assignByMarks() {
    if (!data?.groups.length) {
      setFlash(t("teacherMyStudents.noGroupsYet"));
      return;
    }
    if (!pendingAuto) {
      setPendingAuto(true);
      return;
    }
    setGroupBusy(true);
    try {
      const result = await autoAssignHomeroomGroups();
      setFlash(
        t("teacherMyStudents.marksAssigned", { count: result.assigned }),
      );
      setPendingAuto(false);
      setChecked(new Set());
      await reload();
    } catch (err) {
      setFlash(
        err instanceof Error
          ? err.message
          : t("teacherMyStudents.groupUpdateFailed"),
      );
    } finally {
      setGroupBusy(false);
    }
  }

  async function setLeader(student: HomeroomStudent, leader: boolean) {
    if (leader && !student.group) {
      setFlash(t("teacherMyStudents.leaderNeedOne"));
      return;
    }
    setGroupBusy(true);
    try {
      await setHomeroomGroupLeader(student.studentProfileId, leader);
      setFlash(
        leader
          ? t("teacherMyStudents.leaderSet", {
              name: student.name,
              group: student.group ?? "",
            })
          : t("teacherMyStudents.leaderCleared", { name: student.name }),
      );
      await reload();
    } catch (err) {
      setFlash(
        err instanceof Error
          ? err.message
          : t("teacherMyStudents.groupUpdateFailed"),
      );
    } finally {
      setGroupBusy(false);
    }
  }

  if (loading && !data) {
    return (
      <div className="ms-panel ms-panel--loading">
        <span className="dash-loading-spinner" aria-hidden />
        <p>{t("teacherMyStudents.loading")}</p>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="ms-panel ms-panel--error">
        <h3>{t("teacherMyStudents.unavailable")}</h3>
        <p>{error}</p>
      </div>
    );
  }

  if (!data) return null;

  const classLabel = data.homeroom.sectionName
    ? `${data.homeroom.gradeName} · ${data.homeroom.sectionName}`
    : data.homeroom.gradeName;
  const groupedCount = data.students.filter((s) => s.group).length;
  const checkedStudent =
    checked.size === 1
      ? (data.students.find((s) => checked.has(s.studentProfileId)) ?? null)
      : null;
  const avgAttendance = average(
    data.students.map((s) => s.attendance.rate).filter((n): n is number => n != null),
  );
  const avgResults = average(
    data.students
      .map((s) => s.results.averagePercent)
      .filter((n): n is number => n != null),
  );

  return (
    <div className="ms-panel">
      <AppToast message={flash} tone="success" onDismiss={() => setFlash("")} />

      <section className="ms-hero">
        <div className="ms-hero__copy">
          <p className="ms-hero__eyebrow">{t("teacherMyStudents.hubEyebrow")}</p>
          <h2 className="ms-hero__title">{classLabel}</h2>
          <p className="ms-hero__sub">{t("teacherMyStudents.hubSub")}</p>
        </div>
        <div className="ms-hero__stats">
          <div>
            <strong>{data.students.length}</strong>
            <span>{t("dash.students")}</span>
          </div>
          <div>
            <strong>{groupedCount}</strong>
            <span>{t("teacherMyStudents.inGroups")}</span>
          </div>
          <div>
            <strong>{avgAttendance != null ? `${avgAttendance}%` : "—"}</strong>
            <span>{t("teacherMyStudents.attendShort")}</span>
          </div>
          <div>
            <strong>{avgResults != null ? `${avgResults}%` : "—"}</strong>
            <span>{t("dash.results")}</span>
          </div>
        </div>
      </section>

      <div className="ms-quick">
        <Link href="/teacher/attendance" className="ms-quick__item">
          <DashIcon name="attendance" />
          <span>{t("dash.attendance")}</span>
        </Link>
        <Link href="/teacher/results/by-student" className="ms-quick__item">
          <DashIcon name="results" />
          <span>{t("dash.results")}</span>
        </Link>
        <Link href="/teacher/classwork" className="ms-quick__item">
          <DashIcon name="assign" />
          <span>{t("teacherMyStudents.classwork")}</span>
        </Link>
        <Link href="/teacher/worksheets" className="ms-quick__item">
          <DashIcon name="templates" />
          <span>{t("teacherMyStudents.worksheets")}</span>
        </Link>
        <Link href="/teacher/library" className="ms-quick__item">
          <DashIcon name="library" />
          <span>{t("teacherMyStudents.eLibrary")}</span>
        </Link>
        <Link href="/teacher/scan-id" className="ms-quick__item">
          <DashIcon name="id-card" />
          <span>{t("teacherMyStudents.scanId")}</span>
        </Link>
      </div>

      <div className="ms-toolbar">
        <label className="ms-search">
          <span className="sr-only">{t("teacherMyStudents.searchSr")}</span>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("teacherMyStudents.searchPlaceholder")}
          />
        </label>
        <label className="ms-filter">
          <span>{t("teacherMyStudents.group")}</span>
          <select
            value={groupFilter}
            onChange={(e) => setGroupFilter(e.target.value)}
          >
            <option value="all">{t("teacherMyStudents.allStudents")}</option>
            <option value="ungrouped">{t("teacherMyStudents.ungrouped")}</option>
            {data.groups.map((g) => (
              <option key={g} value={g}>
                {t("teacherMyStudents.groupOption", { group: g })}
              </option>
            ))}
          </select>
        </label>
        <label className="ms-filter">
          <span>{t("teacherMyStudents.sort")}</span>
          <select
            value={sortKey}
            onChange={(e) => setSortKey(e.target.value as SortKey)}
          >
            <option value="name">{t("teacherMyStudents.sortName")}</option>
            <option value="attendance">{t("teacherMyStudents.sortAttendance")}</option>
            <option value="results">{t("teacherMyStudents.sortResults")}</option>
            <option value="classwork">{t("teacherMyStudents.sortClasswork")}</option>
          </select>
        </label>
      </div>

      <section className="ms-groups" aria-label={t("teacherMyStudents.groupsTitle")}>
        <div className="ms-groups__head">
          <div>
            <h3>{t("teacherMyStudents.groupsTitle")}</h3>
            <p>{t("teacherMyStudents.groupsLead")}</p>
          </div>
          <div className="ms-groups__actions">
            <button
              type="button"
              className="ms-btn ms-btn--ghost"
              onClick={toggleAllVisible}
              disabled={filtered.length === 0}
            >
              {filtered.length > 0 &&
              filtered.every((s) => checked.has(s.studentProfileId))
                ? t("teacherMyStudents.clearSelection")
                : t("teacherMyStudents.selectAll")}
            </button>
            <span className="ms-groups__count">
              {t("teacherMyStudents.selectedCount", { count: checked.size })}
            </span>
          </div>
        </div>
        <form
          className="ms-groups__form"
          onSubmit={(e) => {
            e.preventDefault();
            void addGroup(groupName);
          }}
        >
          <input
            value={groupName}
            onChange={(e) => setGroupName(e.target.value)}
            placeholder={t("teacherMyStudents.groupNamePlaceholder")}
            maxLength={40}
            aria-label={t("teacherMyStudents.groupNamePlaceholder")}
          />
          <button
            type="submit"
            className="ms-btn ms-btn--primary"
            disabled={groupBusy || !groupName.trim()}
          >
            {checked.size > 0
              ? t("teacherMyStudents.addGroupWithStudents", { count: checked.size })
              : t("teacherMyStudents.addGroup")}
          </button>
          {checked.size > 0 ? (
            <button
              type="button"
              className="ms-btn ms-btn--ghost"
              disabled={groupBusy}
              onClick={() => void assignMany(null)}
            >
              {t("teacherMyStudents.removeFromGroup")}
            </button>
          ) : null}
          {checked.size === 1 ? (
            <button
              type="button"
              className="ms-btn ms-btn--ghost"
              disabled={groupBusy || !checkedStudent?.group}
              onClick={() => {
                if (!checkedStudent) return;
                void setLeader(checkedStudent, !checkedStudent.groupLeader);
              }}
            >
              {checkedStudent?.groupLeader
                ? t("teacherMyStudents.removeLeader")
                : t("teacherMyStudents.makeLeader")}
            </button>
          ) : null}
          <button
            type="button"
            className="ms-btn ms-btn--ghost"
            disabled={groupBusy || data.groups.length === 0 || data.students.length === 0}
            onClick={() => void assignByMarks()}
          >
            {pendingAuto
              ? t("teacherMyStudents.confirmAssignByMarks")
              : t("teacherMyStudents.assignByMarks")}
          </button>
        </form>
        <p className="ms-groups__hint">{t("teacherMyStudents.assignByMarksHint")}</p>
        {data.groups.length > 0 ? (
          <ul className="ms-group-list">
            {data.groups.map((g) => {
              const members = data.students.filter((s) => s.group === g);
              const leader = members.find((s) => s.groupLeader);
              const count = members.length;
              const editing = editingGroup === g;
              return (
                <li key={g} className="ms-group-row">
                  {editing ? (
                    <form
                      className="ms-group-row__edit"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void renameGroup(g);
                      }}
                    >
                      <input
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        maxLength={40}
                        aria-label={t("teacherMyStudents.groupNamePlaceholder")}
                      />
                      <button
                        type="submit"
                        className="ms-btn ms-btn--primary"
                        disabled={groupBusy || !editDraft.trim()}
                      >
                        {t("teacherMyStudents.saveGroup")}
                      </button>
                      <button
                        type="button"
                        className="ms-btn ms-btn--ghost"
                        disabled={groupBusy}
                        onClick={() => setEditingGroup(null)}
                      >
                        {t("teacherMyStudents.cancelGroup")}
                      </button>
                    </form>
                  ) : (
                    <>
                      <button
                        type="button"
                        className={`ms-chip${groupFilter === g ? " ms-chip--on" : ""}`}
                        disabled={groupBusy}
                        onClick={() => {
                          setPendingAuto(false);
                          if (checked.size > 0) {
                            void assignMany(g);
                            return;
                          }
                          setGroupFilter((cur) => (cur === g ? "all" : g));
                        }}
                      >
                        {g}
                        <span>{count}</span>
                      </button>
                      <label className="ms-group-leader">
                        <span>{t("teacherMyStudents.leaderLabel")}</span>
                        <select
                          value={leader?.studentProfileId ?? ""}
                          disabled={groupBusy || members.length === 0}
                          onChange={(e) => {
                            const id = e.target.value;
                            if (!id) {
                              if (leader) void setLeader(leader, false);
                              return;
                            }
                            const student = members.find(
                              (member) => member.studentProfileId === id,
                            );
                            if (student) void setLeader(student, true);
                          }}
                        >
                          <option value="">
                            {members.length
                              ? t("teacherMyStudents.pickLeader")
                              : t("teacherMyStudents.noMembers")}
                          </option>
                          {members.map((member) => (
                            <option
                              key={member.studentProfileId}
                              value={member.studentProfileId}
                            >
                              {member.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="button"
                        className="ms-btn ms-btn--ghost"
                        disabled={groupBusy}
                        onClick={() => {
                          setPendingDelete(null);
                          setEditingGroup(g);
                          setEditDraft(g);
                        }}
                      >
                        {t("teacherMyStudents.editGroup")}
                      </button>
                      <button
                        type="button"
                        className="ms-btn ms-btn--danger"
                        disabled={groupBusy}
                        onClick={() => void removeGroup(g)}
                      >
                        {pendingDelete === g
                          ? t("teacherMyStudents.confirmDeleteGroup")
                          : t("teacherMyStudents.deleteGroup")}
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="ms-groups__empty">{t("teacherMyStudents.noGroupsYet")}</p>
        )}
      </section>

      <div className="ms-layout">
        <section className="ms-list" aria-label={t("teacherMyStudents.listAria")}>
          {filtered.length === 0 ? (
            <div className="ms-empty">
              <DashIcon name="students" />
              <p>{t("teacherMyStudents.noMatch")}</p>
              <span>{t("teacherMyStudents.noMatchHint")}</span>
            </div>
          ) : (
            <ul>
              {filtered.map((s) => {
                const active = selected?.studentProfileId === s.studentProfileId;
                const isChecked = checked.has(s.studentProfileId);
                const initial = s.name.slice(0, 1).toUpperCase();
                return (
                  <li
                    key={s.studentProfileId}
                    className={isChecked ? "ms-pick--on" : undefined}
                  >
                    <label className="ms-check">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleChecked(s.studentProfileId)}
                        aria-label={t("teacherMyStudents.selectStudentAria", {
                          name: s.name,
                        })}
                      />
                    </label>
                    <button
                      type="button"
                      className={`ms-row${active ? " ms-row--active" : ""}`}
                      onClick={() => setSelected(s)}
                    >
                      <span className="ms-avatar">
                        {s.photoUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={s.photoUrl} alt="" />
                        ) : (
                          <span aria-hidden>{initial}</span>
                        )}
                      </span>
                      <span className="ms-row__body">
                        <strong>{s.name}</strong>
                        <span>
                          {s.studentId ?? t("teacherMyStudents.noId")}
                          {s.group
                            ? ` · ${t("teacherMyStudents.rowGroup", { group: s.group })}`
                            : ` · ${t("teacherMyStudents.rowUngrouped")}`}
                        </span>
                      </span>
                      <span className="ms-row__pills">
                        <span className="ms-mini">
                          A {fmtPct(s.attendance.rate)}
                        </span>
                        <span className="ms-mini ms-mini--results">
                          R {fmtPct(s.results.averagePercent)}
                        </span>
                        <span className="ms-mini ms-mini--work">
                          CW {s.classwork.submitted}
                        </span>
                        {s.groupLeader ? (
                          <span className="ms-mini ms-mini--leader">
                            {t("teacherMyStudents.leaderBadge")}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <aside
          className={`ms-detail${selected && narrow ? " ms-detail--sheet" : ""}`}
          role={selected && narrow ? "dialog" : undefined}
          aria-modal={selected && narrow ? true : undefined}
          aria-label={selected && narrow ? selected.name : undefined}
          onClick={(event) => {
            if (selected && narrow && event.target === event.currentTarget) {
              setSelected(null);
            }
          }}
        >
          {selected ? (
            <StudentDetail
              student={selected}
              busy={busyId === selected.studentProfileId}
              groups={data.groups}
              onAssign={(group) => void assignGroup(selected, group)}
              onSetLeader={(leader) => void setLeader(selected, leader)}
              onClose={() => setSelected(null)}
            />
          ) : (
            <div className="ms-detail-empty">
              <DashIcon name="id-card" />
              <h3>{t("teacherMyStudents.selectStudent")}</h3>
              <p>{t("teacherMyStudents.selectStudentHint")}</p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

function StudentDetail({
  student,
  busy,
  groups,
  onAssign,
  onSetLeader,
  onClose,
}: {
  student: HomeroomStudent;
  busy: boolean;
  groups: string[];
  onAssign: (group: string | null) => void;
  onSetLeader: (leader: boolean) => void;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const initial = student.name.slice(0, 1).toUpperCase();

  return (
    <article className="ms-card">
      <header className="ms-card__hero">
        <div className="ms-avatar ms-avatar--lg">
          {student.photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={student.photoUrl} alt="" />
          ) : (
            <span aria-hidden>{initial}</span>
          )}
        </div>
        <div className="ms-card__who">
          <h3>{student.name}</h3>
          <p>
            {student.grade}
            {student.section ? ` · ${student.section}` : ""}
            {student.studentId ? ` · ${student.studentId}` : ""}
          </p>
        </div>
        <button
          type="button"
          className="ms-card__close"
          onClick={onClose}
          aria-label={t("common.close")}
        >
          ×
        </button>
      </header>

      <section className="ms-overview">
        <h4>{t("teacherMyStudents.overview")}</h4>
        <div className="ms-overview__grid">
          <div className="ms-tile">
            <span>{t("dash.attendance")}</span>
            <strong>{fmtPct(student.attendance.rate)}</strong>
            <small>
              {student.attendance.presentDays}/{student.attendance.markedDays}{" "}
              {t("teacherMyStudents.days30")}
            </small>
          </div>
          <div className="ms-tile">
            <span>{t("dash.results")}</span>
            <strong>{fmtPct(student.results.averagePercent)}</strong>
            <small>
              {t("teacherMyStudents.publishedScores", {
                count: student.results.publishedScores,
              })}
            </small>
          </div>
          <div className="ms-tile">
            <span>{t("teacherMyStudents.classwork")}</span>
            <strong>{student.classwork.submitted}</strong>
            <small>
              {t("teacherMyStudents.gradedPending", {
                graded: student.classwork.graded,
                pending: student.classwork.pending,
              })}
            </small>
          </div>
          <div className="ms-tile">
            <span>{t("teacherMyStudents.library")}</span>
            <strong>
              {student.library.avgProgress != null
                ? `${student.library.avgProgress}%`
                : "—"}
            </strong>
            <small>
              {t("teacherMyStudents.resourcesOpened", {
                count: student.library.resources,
              })}
            </small>
          </div>
        </div>
      </section>

      <dl className="ms-card__stats">
        <div>
          <dt>{t("teacherMyStudents.phone")}</dt>
          <dd>{student.phone ?? "—"}</dd>
        </div>
        <div>
          <dt>{t("teacherMyStudents.cardCode")}</dt>
          <dd>
            <code>{student.cardCode ?? "—"}</code>
          </dd>
        </div>
        <div>
          <dt>{t("teacherMyStudents.gender")}</dt>
          <dd>{student.gender ?? "—"}</dd>
        </div>
        <div>
          <dt>{t("teacherMyStudents.behaviorNotes")}</dt>
          <dd>{student.behaviorNotes}</dd>
        </div>
      </dl>

      <div className="ms-card__groups">
        <h4>{t("teacherMyStudents.learningGroup")}</h4>
        <div className="ms-group-chips">
          {groups.length === 0 ? (
            <p className="ms-groups__empty">{t("teacherMyStudents.noGroupsToAssign")}</p>
          ) : (
            groups.map((g) => (
              <button
                key={g}
                type="button"
                className={`ms-chip${student.group === g ? " ms-chip--on" : ""}`}
                disabled={busy}
                onClick={() => onAssign(g)}
              >
                {g}
              </button>
            ))
          )}
          {student.group ? (
            <button
              type="button"
              className="ms-chip ms-chip--clear"
              disabled={busy}
              onClick={() => onAssign(null)}
            >
              {t("common.clear")}
            </button>
          ) : null}
          {student.group ? (
            <button
              type="button"
              className={`ms-chip${student.groupLeader ? " ms-chip--on" : ""}`}
              disabled={busy}
              onClick={() => onSetLeader(!student.groupLeader)}
            >
              {student.groupLeader
                ? t("teacherMyStudents.removeLeader")
                : t("teacherMyStudents.makeLeader")}
            </button>
          ) : null}
        </div>
      </div>

      <div className="ms-card__actions">
        <Link href="/teacher/attendance" className="ms-btn ms-btn--primary">
          {t("dash.attendance")}
        </Link>
        <Link
          href="/teacher/results/by-student"
          className="ms-btn ms-btn--ghost"
        >
          {t("dash.results")}
        </Link>
        <Link href="/teacher/classwork" className="ms-btn ms-btn--ghost">
          {t("teacherMyStudents.classwork")}
        </Link>
        <Link href="/teacher/library" className="ms-btn ms-btn--ghost">
          {t("teacherMyStudents.library")}
        </Link>
        <Link href="/teacher/scan-id" className="ms-btn ms-btn--ghost">
          {t("teacherMyStudents.scanId")}
        </Link>
      </div>
    </article>
  );
}

function average(nums: number[]) {
  if (!nums.length) return null;
  return Math.round(nums.reduce((a, b) => a + b, 0) / nums.length);
}

function fmtPct(n: number | null | undefined) {
  return n != null ? `${n}%` : "—";
}
