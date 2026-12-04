"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useLocale } from "@/components/i18n/locale-provider";
import { apiDelete, apiFetch, apiPost } from "@/lib/api";
import { AUTH_REFRESH_TOKEN_KEY, AUTH_TOKEN_KEY, clearSessionStorage } from "@/lib/auth";
import type { AppLocale } from "@/lib/i18n";

type DeviceSession = {
  id: string;
  deviceLabel: string;
  ip: string | null;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
};

type SessionList = {
  sessions: DeviceSession[];
  accessToken?: string;
  refreshToken?: string;
};

function dateLocaleTag(locale: AppLocale) {
  return locale === "am" ? "am-ET" : undefined;
}

function activityLabel(
  iso: string,
  t: (key: string, vars?: Record<string, string | number>) => string,
) {
  const delta = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(delta) || delta < 2 * 60 * 1000) return t("profile.activeNow");
  const mins = Math.round(delta / 60000);
  if (mins < 60) return t("profile.lastActiveMin", { count: mins });
  const hours = Math.round(mins / 60);
  if (hours < 36) return t("profile.lastActiveHour", { count: hours });
  return t("profile.signedInOn", {
    when: new Date(iso).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    }),
  });
}

function rememberTokens(accessToken?: string, refreshToken?: string) {
  if (!accessToken || !refreshToken || typeof localStorage === "undefined") return;
  localStorage.setItem(AUTH_TOKEN_KEY, accessToken);
  localStorage.setItem(AUTH_REFRESH_TOKEN_KEY, refreshToken);
}

export function SignedInDevices({
  locale,
  onToast,
}: {
  locale: AppLocale;
  onToast: (message: string) => void;
}) {
  const { t } = useLocale();
  const [sessions, setSessions] = useState<DeviceSession[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<
    { kind: "one"; row: DeviceSession } | { kind: "others" } | null
  >(null);

  useEffect(() => {
    let cancelled = false;
    void apiFetch<SessionList>("/auth/sessions")
      .then((res) => {
        if (cancelled) return;
        rememberTokens(res.accessToken, res.refreshToken);
        setSessions(res.sessions);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : t("profile.devicesLoadFailed"));
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  const others = (sessions ?? []).filter((row) => !row.current).length;

  async function reload() {
    const res = await apiFetch<SessionList>("/auth/sessions");
    rememberTokens(res.accessToken, res.refreshToken);
    setSessions(res.sessions);
  }

  async function signOutOthers() {
    setBusy(true);
    setError("");
    try {
      const res = await apiPost<SessionList>("/auth/sessions/revoke-others", {});
      rememberTokens(res.accessToken, res.refreshToken);
      await reload();
      setPending(null);
      onToast(t("profile.othersSignedOut"));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("profile.devicesLoadFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function signOutOne(row: DeviceSession) {
    setBusy(true);
    setError("");
    try {
      const res = await apiDelete<{ current: boolean }>(`/auth/sessions/${row.id}`);
      if (res.current || row.current) {
        clearSessionStorage();
        window.location.href = "/login";
        return;
      }
      setSessions((current) => (current ?? []).filter((item) => item.id !== row.id));
      setPending(null);
      onToast(t("profile.deviceSignedOut"));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("profile.devicesLoadFailed"));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!pending) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) setPending(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pending, busy]);

  return (
    <section className="profile-card">
      <div className="profile-card__head">
        <div>
          <h3 className="profile-card__title">{t("profile.devicesTitle")}</h3>
          <p className="profile-card__sub">{t("profile.devicesSub")}</p>
        </div>
      </div>
      <p className="profile-card__hint">{t("profile.devicesHint")}</p>
      {error ? (
        <p className="profile-form__error" role="alert">
          {error}
        </p>
      ) : null}
      {sessions == null && !error ? (
        <p className="profile-card__sub">{t("profile.loadingProfile")}</p>
      ) : null}
      {sessions && sessions.length === 0 ? (
        <p className="profile-card__sub">{t("profile.devicesEmpty")}</p>
      ) : null}
      {sessions && sessions.length > 0 ? (
        <ul className="profile-devices">
          {sessions.map((row) => (
            <li
              key={row.id}
              className={`profile-device${row.current ? " profile-device--current" : ""}`}
            >
              <div className="profile-device__top">
                <strong>{row.deviceLabel}</strong>
                {row.current ? (
                  <span className="profile-device__badge">{t("profile.thisDevice")}</span>
                ) : (
                  <button
                    type="button"
                    className="profile-btn profile-btn--ghost"
                    disabled={busy}
                    onClick={() => setPending({ kind: "one", row })}
                  >
                    {t("profile.signOutDevice")}
                  </button>
                )}
              </div>
              <p className="profile-device__meta">
                {activityLabel(row.lastSeenAt, t)}
                {" · "}
                {t("profile.signedInOn", {
                  when: new Date(row.createdAt).toLocaleString(dateLocaleTag(locale), {
                    month: "short",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  }),
                })}
                {row.ip ? ` · ${row.ip}` : ""}
              </p>
            </li>
          ))}
        </ul>
      ) : null}
      {others > 0 ? (
        <div className="profile-devices__actions">
          <button
            type="button"
            className="profile-btn"
            disabled={busy}
            onClick={() => setPending({ kind: "others" })}
          >
            {t("profile.signOutOthers")}
          </button>
        </div>
      ) : null}
      {pending && typeof document !== "undefined"
        ? createPortal(
            <div className="profile-confirm" role="presentation" onClick={() => !busy && setPending(null)}>
              <div
                className="profile-confirm__card"
                role="dialog"
                aria-modal="true"
                aria-labelledby="profile-confirm-title"
                onClick={(event) => event.stopPropagation()}
              >
                <p className="profile-confirm__kicker">{t("profile.devicesTitle")}</p>
                <h3 id="profile-confirm-title">
                  {pending.kind === "one"
                    ? t("profile.confirmSignOutTitle")
                    : t("profile.confirmOthersTitle")}
                </h3>
                <p className="profile-confirm__body">
                  {pending.kind === "one"
                    ? t("profile.confirmSignOutBody", { device: pending.row.deviceLabel })
                    : t("profile.confirmOthersBody")}
                </p>
                <div className="profile-confirm__actions">
                  <button
                    type="button"
                    className="profile-btn profile-btn--ghost"
                    disabled={busy}
                    onClick={() => setPending(null)}
                  >
                    {t("common.cancel")}
                  </button>
                  <button
                    type="button"
                    className="profile-btn profile-btn--danger"
                    disabled={busy}
                    onClick={() =>
                      void (pending.kind === "one" ? signOutOne(pending.row) : signOutOthers())
                    }
                  >
                    {pending.kind === "one"
                      ? t("profile.signOutDevice")
                      : t("profile.signOutOthers")}
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </section>
  );
}
