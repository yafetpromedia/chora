"use client";

import { FormEvent, useEffect, useRef, useState, type ReactNode } from "react";
import { DashIcon } from "@/components/dashboard/dash-icons";
import { useLocale } from "@/components/i18n/locale-provider";
import { ROLE_TEMPLATE_LABELS } from "@/lib/permissions";
import type { AppLocale } from "@/lib/i18n";
import {
  getMyProfile,
  updateMyProfile,
  type UserProfile,
} from "@/lib/profile";
import { SignedInDevices } from "@/components/profile/signed-in-devices";
import { fileToPhotoDataUrl } from "@/lib/student-photo";
import { AppToast } from "@/components/ui/app-toast";

function dateLocaleTag(locale: AppLocale) {
  return locale === "am" ? "am-ET" : undefined;
}

function formatDate(iso: string, dateLocale?: string) {
  try {
    return new Date(iso).toLocaleDateString(dateLocale, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return iso;
  }
}

const ROLE_KEYS = ["admin", "staff", "teacher", "parent", "student"] as const;

function roleLabel(role: string, t: (key: string) => string) {
  if ((ROLE_KEYS as readonly string[]).includes(role)) {
    return t(`roles.${role}`);
  }
  return role;
}

function isPlaceholderInbox(email: string) {
  return /@(parent|users)\.(chora|campusone)\.app$/i.test(email.trim());
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase() || "?";
}

export function UserProfilePanel({ asideExtra }: { asideExtra?: ReactNode }) {
  const { t, locale } = useLocale();
  const dateLocale = dateLocaleTag(locale);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const data = await getMyProfile();
        setProfile(data);
        setUsername(data.user.username);
        setEmail(data.user.email);
        setFirstName(data.user.firstName);
        setLastName(data.user.lastName);
        setPhone(data.user.phone ?? "");
      } catch (err) {
        setError(
          err instanceof Error ? err.message : t("profile.unavailable"),
        );
      } finally {
        setLoading(false);
      }
    })();
  }, [t]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const password = newPassword.trim();
    if (password && password.length < 8) {
      setToast(null);
      setError(t("profile.passwordTooShort"));
      return;
    }
    if (!form.checkValidity()) {
      const field = form.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
        ":invalid",
      );
      field?.focus();
      setToast(null);
      setError(field?.validationMessage || t("profile.unavailable"));
      return;
    }
    setSaving(true);
    setError("");
    setToast(null);
    try {
      const updated = await updateMyProfile({
        username: username.trim(),
        email: email.trim(),
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        phone: phone.trim() || undefined,
        newPassword: newPassword.trim() || undefined,
      });
      setProfile(updated);
      setUsername(updated.user.username);
      setEmail(updated.user.email);
      setFirstName(updated.user.firstName);
      setLastName(updated.user.lastName);
      setPhone(updated.user.phone ?? "");
      setNewPassword("");
      setToast(t("profile.profileSaved"));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("profile.unavailable"));
    } finally {
      setSaving(false);
    }
  }

  async function savePhoto(photoUrl: string) {
    setPhotoBusy(true);
    setError("");
    try {
      const updated = await updateMyProfile({ photoUrl });
      setProfile(updated);
      setToast(photoUrl ? t("profile.photoSaved") : t("profile.photoRemoved"));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("profile.unavailable"));
    } finally {
      setPhotoBusy(false);
      if (photoInputRef.current) photoInputRef.current.value = "";
    }
  }

  async function onPhotoFile(file: File | undefined) {
    if (!file) return;
    try {
      const dataUrl = await fileToPhotoDataUrl(file);
      await savePhoto(dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("profile.unavailable"));
      setPhotoBusy(false);
    }
  }

  async function copyJoinCode() {
    if (!profile) return;
    try {
      await navigator.clipboard.writeText(profile.school.joinCode);
      setToast(t("profile.joinCopied"));
    } catch {
      setError(t("profile.unavailable"));
    }
  }

  if (loading) {
    return (
      <div className="profile-page">
        <div className="profile-empty profile-empty--loading">
          <span className="dash-loading-spinner" aria-hidden />
          <p>{t("profile.loadingProfile")}</p>
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="profile-page">
        <div className="profile-empty">
          <DashIcon name="profile" />
          <p>{error || t("profile.unavailable")}</p>
        </div>
      </div>
    );
  }

  const { user, school, student, teacher, children } = profile;
  const displayName = [user.firstName, user.lastName].filter(Boolean).join(" ");
  const roleText = roleLabel(user.role, t);
  const templateLabel =
    user.roleTemplateName ??
    (user.roleTemplateSlug ? ROLE_TEMPLATE_LABELS[user.roleTemplateSlug] : null);
  const showTemplate =
    !!templateLabel &&
    templateLabel.trim().toLowerCase() !== roleText.trim().toLowerCase();
  const homeroomLabel = teacher?.homeroomGrade
    ? `${teacher.homeroomGrade}${teacher.homeroomSection ? ` · ${teacher.homeroomSection}` : ""}`
    : null;

  return (
    <div className="profile-page">
      <AppToast message={error} tone="error" onDismiss={() => setError("")} />
      <AppToast message={toast} tone="success" onDismiss={() => setToast(null)} />

      <header className="profile-hero">
        <div className="profile-hero__identity">
          <div className="profile-hero__photo">
            <button
              type="button"
              className="profile-hero__avatar"
              onClick={() => photoInputRef.current?.click()}
              disabled={photoBusy}
              aria-label={user.photoUrl ? t("profile.changePhoto") : t("profile.addPhoto")}
            >
              {user.photoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={user.photoUrl} alt="" />
              ) : (
                initials(displayName)
              )}
            </button>
            <button
              type="button"
              className="profile-hero__photo-link"
              onClick={() => photoInputRef.current?.click()}
              disabled={photoBusy}
            >
              <DashIcon name="camera" className="dash-icon dash-icon--sm" />
              {photoBusy
                ? t("common.saving")
                : user.photoUrl
                  ? t("profile.changePhoto")
                  : t("profile.addPhoto")}
            </button>
            {user.photoUrl ? (
              <button
                type="button"
                className="profile-hero__photo-link"
                onClick={() => void savePhoto("")}
                disabled={photoBusy}
              >
                {t("profile.removePhoto")}
              </button>
            ) : null}
            <input
              ref={photoInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              onChange={(e) => void onPhotoFile(e.target.files?.[0])}
            />
          </div>
          <div className="profile-hero__main">
            <p className="profile-hero__eyebrow">{t("profile.yourAccount")}</p>
            <h2 className="profile-hero__name">{displayName}</h2>
            <p className="profile-hero__email">
              {user.email}
              <span className="profile-hero__email-sep"> · </span>
              {school.name}
            </p>
          </div>
        </div>
        <div className="profile-hero__role">
          <span className="profile-chip">{roleText}</span>
          {showTemplate ? (
            <span className="profile-chip profile-chip--muted">{templateLabel}</span>
          ) : null}
        </div>
      </header>

      <div className="profile-layout">
        <aside className="profile-aside">
          <section className="profile-card">
            <div className="profile-card__head">
              <div>
                <h3 className="profile-card__title">{t("profile.accountDetails")}</h3>
                <p className="profile-card__sub">{t("profile.accountDetailsSub")}</p>
              </div>
              <span className="profile-card__icon" aria-hidden>
                <DashIcon name="settings" />
              </span>
            </div>
            <dl className="profile-facts">
              <div>
                <dt>{t("profile.school")}</dt>
                <dd>{school.name}</dd>
              </div>
              <div>
                <dt>{t("profile.role")}</dt>
                <dd>{showTemplate ? `${roleText} · ${templateLabel}` : roleText}</dd>
              </div>
              <div>
                <dt>{t("profile.usernameValue")}</dt>
                <dd>
                  <code>{user.username}</code>
                </dd>
              </div>
              <div>
                <dt>{t("profile.email")}</dt>
                <dd>{user.email}</dd>
              </div>
              <div>
                <dt>{t("profile.joinCode")}</dt>
                <dd>
                  <button
                    type="button"
                    className="profile-copy"
                    onClick={() => void copyJoinCode()}
                    title={t("common.copy")}
                  >
                    <code>{school.joinCode}</code>
                  </button>
                </dd>
              </div>
              <div>
                <dt>{t("profile.phone")}</dt>
                <dd>{user.phone?.trim() || "—"}</dd>
              </div>
              <div>
                <dt>{t("profile.memberSince")}</dt>
                <dd>{formatDate(user.createdAt, dateLocale)}</dd>
              </div>
              {user.externalRef ? (
                <div>
                  <dt>{t("profile.idRef")}</dt>
                  <dd>{user.externalRef}</dd>
                </div>
              ) : null}
            </dl>
          </section>

          {student ? (
            <section className="profile-card">
              <div className="profile-card__head">
                <div>
                  <h3 className="profile-card__title">{t("profile.studentRecord")}</h3>
                  <p className="profile-card__sub">{t("profile.enrollment")}</p>
                </div>
                <span className="profile-card__icon" aria-hidden>
                  <DashIcon name="students" />
                </span>
              </div>
              <dl className="profile-facts">
                <div>
                  <dt>{t("profile.grade")}</dt>
                  <dd>
                    {student.grade}
                    {student.section ? ` · ${student.section}` : ""}
                  </dd>
                </div>
                {student.classGroup ? (
                  <div>
                    <dt>{t("profile.classGroup")}</dt>
                    <dd>{student.classGroup}</dd>
                  </div>
                ) : null}
                {student.classGroup ? (
                  <div>
                    <dt>{t("profile.groupLeader")}</dt>
                    <dd>
                      {student.isClassGroupLeader
                        ? t("profile.youAreLeader")
                        : student.classGroupLeader || t("profile.noLeaderYet")}
                    </dd>
                  </div>
                ) : null}
                {student.fan ? (
                  <div>
                    <dt>{t("profile.fan")}</dt>
                    <dd>{student.fan}</dd>
                  </div>
                ) : null}
              </dl>
            </section>
          ) : null}

          {teacher ? (
            <section className="profile-card">
              <div className="profile-card__head">
                <div>
                  <h3 className="profile-card__title">{t("profile.teaching")}</h3>
                  <p className="profile-card__sub">{t("profile.campusRole")}</p>
                </div>
                <span className="profile-card__icon" aria-hidden>
                  <DashIcon name="teachers" />
                </span>
              </div>
              {homeroomLabel ? (
                <dl className="profile-facts">
                  <div>
                    <dt>{t("profile.homeroom")}</dt>
                    <dd>{homeroomLabel}</dd>
                  </div>
                  {templateLabel ? (
                    <div>
                      <dt>{t("profile.role")}</dt>
                      <dd>{templateLabel}</dd>
                    </div>
                  ) : null}
                </dl>
              ) : (
                <p className="profile-facts__empty">{t("profile.noHomeroom")}</p>
              )}
              <h4 className="profile-subjects__title">{t("profile.subjects")}</h4>
              {(teacher.subjects ?? []).length > 0 ? (
                <ul className="profile-subjects">
                  {(teacher.subjects ?? []).map((row) => (
                    <li key={`${row.subject}-${row.grade}-${row.section ?? ""}`}>
                      <strong>{row.subject}</strong>
                      <span>
                        {row.grade}
                        {row.section ? ` · ${row.section}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="profile-facts__empty">{t("profile.noSubjects")}</p>
              )}
            </section>
          ) : null}

          {children.length > 0 ? (
            <section className="profile-card">
              <div className="profile-card__head">
                <div>
                  <h3 className="profile-card__title">{t("profile.linkedStudents")}</h3>
                  <p className="profile-card__sub">
                    {t("profile.linked", { count: children.length })}
                  </p>
                </div>
                <span className="profile-card__icon" aria-hidden>
                  <DashIcon name="users" />
                </span>
              </div>
              <ul className="profile-children">
                {children.map((c) => (
                  <li key={`${c.name}-${c.grade}`}>
                    <span className="profile-children__avatar" aria-hidden>
                      {initials(c.name)}
                    </span>
                    <div>
                      <strong>{c.name}</strong>
                      <span>
                        {c.grade}
                        {c.section ? ` · ${c.section}` : ""}
                        {c.classGroup ? ` · ${c.classGroup}` : ""}
                        {c.classGroup && c.classGroupLeader
                          ? ` · ${t("profile.groupLeader")} ${c.classGroupLeader}`
                          : ""}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {asideExtra}
        </aside>

        <main className="profile-main">
          <section className="profile-card profile-card--form">
            <div className="profile-card__head">
              <div>
                <h3 className="profile-card__title">{t("profile.editProfile")}</h3>
                <p className="profile-card__sub">{t("profile.editProfileSub")}</p>
              </div>
              <span className="profile-card__icon" aria-hidden>
                <DashIcon name="profile" />
              </span>
            </div>
            <p className="profile-card__hint">
              {t("profile.editHint", { code: school.joinCode })}
            </p>
            <form className="profile-form" onSubmit={(e) => void onSubmit(e)}>
              <label className="profile-field">
                <span>{t("profile.username")}</span>
                <input
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                  minLength={3}
                  autoComplete="username"
                  placeholder={t("profile.usernamePlaceholder")}
                />
              </label>
              <label className="profile-field">
                <span>{t("profile.email")}</span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoComplete="email"
                  placeholder={t("profile.emailPlaceholder")}
                />
                <p
                  className={
                    isPlaceholderInbox(email)
                      ? "profile-card__hint"
                      : "profile-card__sub"
                  }
                >
                  {isPlaceholderInbox(email)
                    ? t("profile.emailPlaceholderHint")
                    : t("profile.emailOwnHint")}
                </p>
              </label>
              <div className="profile-form__row">
                <label className="profile-field">
                  <span>{t("profile.firstName")}</span>
                  <input
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    required
                  />
                </label>
                <label className="profile-field">
                  <span>{t("profile.lastName")}</span>
                  <input
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    required
                  />
                </label>
              </div>
              <label className="profile-field">
                <span>{t("profile.phone")}</span>
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder={t("profile.phonePlaceholder")}
                  inputMode="tel"
                />
              </label>
              <label className="profile-field">
                <span>{t("profile.newPassword")}</span>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder={t("profile.keepPassword")}
                  autoComplete="new-password"
                />
              </label>
              {error ? (
                <p className="profile-form__error" role="alert">
                  {error}
                </p>
              ) : null}
              <div className="profile-form__actions">
                <button type="submit" className="profile-btn" disabled={saving}>
                  {saving ? t("common.saving") : t("profile.saveChanges")}
                </button>
              </div>
            </form>
          </section>
          <SignedInDevices
            locale={locale}
            onToast={(message) => setToast(message)}
          />
        </main>
      </div>
    </div>
  );
}