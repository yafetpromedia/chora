"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { AuthInput } from "@/components/auth/auth-input";
import { LoginShell } from "@/components/auth/login-shell";
import { useLocale } from "@/components/i18n/locale-provider";
import { resetPassword } from "@/lib/api";

export default function ResetPasswordPage() {
  const { t } = useLocale();
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("token") ?? "";
    setToken(value);
    setReady(true);
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password.length < 8) {
      setError(t("auth.resetShort"));
      return;
    }
    if (password !== confirm) {
      setError(t("auth.resetMismatch"));
      return;
    }
    setLoading(true);
    setError("");
    try {
      await resetPassword(token, password);
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("auth.resetInvalid"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <LoginShell error={error || undefined}>
      {done ? (
        <div className="reg-form login-form">
          <div className="reg-form__step">
            <h2 className="reg-form__title">{t("auth.resetTitle")}</h2>
            <p className="login-form__lead">{t("auth.resetDone")}</p>
            <Link href="/login" className="reg-form__next login-form__reset-link">
              {t("auth.signInArrow")}
            </Link>
          </div>
        </div>
      ) : (
        <form onSubmit={(e) => void onSubmit(e)} className="reg-form login-form">
          <div className="reg-form__step">
            <h2 className="reg-form__title">{t("auth.resetTitle")}</h2>
            <p className="login-form__lead">
              {ready && !token ? t("auth.resetMissing") : t("auth.resetLead")}
            </p>
            {token ? (
              <div className="reg-form__grid reg-form__grid--single login-form__fields">
                <AuthInput
                  id="reset-password"
                  label={t("auth.resetPassword")}
                  type="password"
                  icon="password"
                  variant="login"
                  autoComplete="new-password"
                  value={password}
                  onChange={setPassword}
                  required
                  minLength={8}
                />
                <AuthInput
                  id="reset-confirm"
                  label={t("auth.resetConfirm")}
                  type="password"
                  icon="password"
                  variant="login"
                  autoComplete="new-password"
                  value={confirm}
                  onChange={setConfirm}
                  required
                  minLength={8}
                />
              </div>
            ) : null}
          </div>
          {token ? (
            <div className="reg-form__actions login-form__actions">
              <Link href="/login" className="reg-form__back">
                {t("auth.forgotBack")}
              </Link>
              <button type="submit" className="reg-form__next" disabled={loading || !ready}>
                {loading ? t("auth.resetSaving") : t("auth.resetSubmit")}
              </button>
            </div>
          ) : ready ? (
            <div className="reg-form__actions login-form__actions">
              <Link href="/login" className="reg-form__back">
                {t("auth.forgotBack")}
              </Link>
              <span />
            </div>
          ) : null}
        </form>
      )}
    </LoginShell>
  );
}
