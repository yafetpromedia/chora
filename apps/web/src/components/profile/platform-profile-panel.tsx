"use client";

import { FormEvent, useEffect, useState } from "react";
import { DashIcon } from "@/components/dashboard/dash-icons";
import { useLocale } from "@/components/i18n/locale-provider";
import type { AppLocale } from "@/lib/i18n";
import {
  PLATFORM_USER_KEY,
  type PlatformUser,
} from "@/lib/platform-auth";
import {
  getPlatformProfile,
  updatePlatformProfile,
  type PlatformProfile,
} from "@/lib/platform-profile";
import { AppToast } from "@/components/ui/app-toast";

function dateLocaleTag(locale: AppLocale) {
  return locale === "am" ? "am-ET" : undefined;
}

function formatDate(iso: string, dateLocale?: string) {
  try {
    return new Date(iso).toLocaleDateString(dateLocale, {
      month: "long",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return iso;
  }
}

function initials(first: string, last: string) {
  const a = first.trim().charAt(0);
  const b = last.trim().charAt(0);
  return `${a}${b}`.toUpperCase() || "?";
}

type Props = {
  onUserUpdated?: (user: PlatformUser) => void;
};

export function PlatformProfilePanel({ onUserUpdated }: Props) {
  const { t, locale } = useLocale();
  const dateLocale = dateLocaleTag(locale);
  const [profile, setProfile] = useState<PlatformProfile | null>(null);
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    void getPlatformProfile()
      .then((data) => {
        setProfile(data);
        setEmail(data.user.email);
        setFirstName(data.user.firstName);
        setLastName(data.user.lastName);
      })
      .catch((err) =>
        setError(err instanceof Error ? err.message : t("platformProfileUi.loadFailed")),
      )
      .finally(() => setLoading(false));
  }, []);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = newPassword.trim();
    if (password && password.length < 8) {
      setToast(null);
      setError(t("profile.passwordTooShort"));
      return;
    }
    const form = e.currentTarget;
    if (!form.checkValidity()) {
      const field = form.querySelector<HTMLInputElement>(":invalid");
      field?.focus();
      setToast(null);
      setError(field?.validationMessage || t("platformProfileUi.saveFailed"));
      return;
    }
    setSaving(true);
    setError("");
    setToast(null);
    try {
      const updated = await updatePlatformProfile({
        email: email.trim(),
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        newPassword: newPassword.trim() || undefined,
      });
      setProfile(updated);
      setEmail(updated.user.email);
      setFirstName(updated.user.firstName);
      setLastName(updated.user.lastName);
      setNewPassword("");
      setToast(t("platformProfileUi.profileSaved"));
      const sessionUser: PlatformUser = {
        id: updated.user.id,
        email: updated.user.email,
        firstName: updated.user.firstName,
        lastName: updated.user.lastName,
        role: updated.user.role,
        scope: "platform",
        permissions: updated.user.permissions,
      };
      localStorage.setItem(PLATFORM_USER_KEY, JSON.stringify(sessionUser));
      onUserUpdated?.(sessionUser);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("platformProfileUi.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="plat-subjects-v2 plat-subjects-v2--loading">
        <div className="plat-curriculum__skeleton plat-curriculum__skeleton--hero" />
        <div className="plat-curriculum__skeleton" />
      </div>
    );
  }

  if (!profile) {
    return (
      <p className="auth-alert auth-alert--error">
        {error || t("platformProfileUi.unavailable")}
      </p>
    );
  }

  const { user } = profile;
  const displayName =
    [firstName, lastName].map((part) => part.trim()).filter(Boolean).join(" ") ||
    user.email;

  return (
    <div className="profile-page">
      <AppToast message={error} tone="error" onDismiss={() => setError("")} />
      <AppToast message={toast} tone="success" onDismiss={() => setToast(null)} />

      <header className="profile-hero">
        <div className="profile-hero__identity">
          <span className="profile-hero__avatar" aria-hidden>
            {initials(firstName, lastName)}
          </span>
          <div className="profile-hero__main">
            <p className="profile-hero__eyebrow">{t("platformProfileUi.eyebrow")}</p>
            <h2 className="profile-hero__name">{displayName}</h2>
            <p className="profile-hero__email">{user.email}</p>
            <div className="profile-hero__chips">
              <span className="profile-chip">{user.role}</span>
            </div>
          </div>
        </div>
        <div className="profile-hero__stats">
          <div className="profile-stat">
            <strong>{user.role}</strong>
            <span>{t("platformProfileUi.role")}</span>
          </div>
          <div className="profile-stat">
            <strong>{user.permissions.length}</strong>
            <span>{t("platformProfileUi.capabilities")}</span>
          </div>
          <div className="profile-stat">
            <strong>{formatDate(user.createdAt, dateLocale)}</strong>
            <span>{t("platformProfileUi.memberSince")}</span>
          </div>
        </div>
      </header>

      <div className="profile-layout">
        <aside className="profile-aside">
          <section className="profile-card" aria-label={t("platformProfileUi.accountDetailsAria")}>
            <div className="profile-card__head">
              <div>
                <h3 className="profile-card__title">{t("platformProfileUi.accountDetailsAria")}</h3>
                <p className="profile-card__sub">{user.email}</p>
              </div>
            </div>
            <dl className="profile-facts">
              <div>
                <dt>{t("platformProfileUi.email")}</dt>
                <dd>{user.email}</dd>
              </div>
              <div>
                <dt>{t("platformProfileUi.memberSince")}</dt>
                <dd>{formatDate(user.createdAt, dateLocale)}</dd>
              </div>
              <div>
                <dt>{t("platformProfileUi.permissions")}</dt>
                <dd>
                  {t("platformProfileUi.capabilitiesCount", {
                    count: user.permissions.length,
                  })}
                </dd>
              </div>
            </dl>
          </section>
        </aside>

        <main className="profile-main">
          <section className="profile-card profile-card--form">
            <div className="profile-card__head">
              <div>
                <h3 className="profile-card__title">{t("platformProfileUi.editTitle")}</h3>
                <p className="profile-card__sub">{t("platformProfileUi.editSub")}</p>
              </div>
              <span className="profile-card__icon" aria-hidden>
                <DashIcon name="profile" />
              </span>
            </div>
            <form className="profile-form" noValidate onSubmit={(e) => void onSubmit(e)}>
              <label className="profile-field">
                <span>{t("platformProfileUi.email")}</span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoComplete="email"
                />
              </label>
              <div className="profile-form__row">
                <label className="profile-field">
                  <span>{t("platformProfileUi.firstName")}</span>
                  <input
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    required
                    autoComplete="given-name"
                  />
                </label>
                <label className="profile-field">
                  <span>{t("platformProfileUi.lastName")}</span>
                  <input
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    required
                    autoComplete="family-name"
                  />
                </label>
              </div>
              <label className="profile-field">
                <span>{t("platformProfileUi.newPassword")}</span>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder={t("platformProfileUi.keepPassword")}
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
                  {saving ? t("platformProfileUi.saving") : t("platformProfileUi.saveChanges")}
                </button>
              </div>
            </form>
          </section>
        </main>
      </div>
    </div>
  );
}
