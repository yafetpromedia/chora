"use client";

import { useState } from "react";
import { useLocale } from "@/components/i18n/locale-provider";
import {
  sendFayedaCode,
  sendSignupFayedaCode,
  verifyFayedaCode,
  verifySignupFayedaCode,
  type FayedaVerifiedProfile,
} from "@/lib/fayeda";

type Props = {
  onVerified: (profile: FayedaVerifiedProfile) => void;
  onClear?: () => void;
  signup?: boolean;
};

function fullName(profile: FayedaVerifiedProfile) {
  return [profile.firstName, profile.middleName, profile.lastName]
    .filter(Boolean)
    .join(" ");
}

export function FayedaVerifyPanel({ onVerified, onClear, signup = false }: Props) {
  const { t, locale } = useLocale();
  const [step, setStep] = useState<"idle" | "code-sent" | "verified">("idle");
  const [identifier, setIdentifier] = useState("");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [maskedPhone, setMaskedPhone] = useState("");
  const [code, setCode] = useState("");
  const [profile, setProfile] = useState<FayedaVerifiedProfile | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function reset() {
    setStep("idle");
    setSessionId(null);
    setMaskedPhone("");
    setCode("");
    setProfile(null);
    setIdentifier("");
    setError("");
    onClear?.();
  }

  async function send() {
    const id = identifier.replace(/\D/g, "");
    if (id.length !== 12 && id.length !== 16) {
      setError(t("studentRegisterUi.invalidFanFcn"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = signup ? await sendSignupFayedaCode(id) : await sendFayedaCode(id);
      setSessionId(result.sessionId);
      setMaskedPhone(result.maskedPhone);
      setStep("code-sent");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("studentRegisterUi.sendCodeFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    if (!sessionId) return;
    setBusy(true);
    setError("");
    try {
      const next = signup
        ? await verifySignupFayedaCode(sessionId, code)
        : await verifyFayedaCode(sessionId, code);
      setProfile(next);
      setStep("verified");
      onVerified(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("studentRegisterUi.verifyFailed"));
    } finally {
      setBusy(false);
    }
  }

  const dob = profile?.dateOfBirth
    ? new Date(profile.dateOfBirth).toLocaleDateString(locale === "am" ? "am-ET" : undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "";

  return (
    <section className="fayeda-panel">
      <div className="fayeda-panel__head">
        <span className="fayeda-panel__badge">{t("studentsUi.fayeda")}</span>
        <h3 className="fayeda-panel__title">{t("studentRegisterUi.verifyIdentityOptional")}</h3>
      </div>
      {error ? <p className="stu-toast stu-toast--error">{error}</p> : null}
      {step === "verified" && profile ? (
        <div className="fayeda-profile">
          <img className="fayeda-profile__photo" src={profile.photoUrl} alt="" width={96} height={120} />
          <div className="fayeda-profile__body">
            <p className="fayeda-profile__name">{fullName(profile)}</p>
            <dl className="fayeda-profile__meta">
              <div>
                <dt>{t("studentRegisterUi.fanOrFcn")}</dt>
                <dd>{profile.fan || profile.fcn}</dd>
              </div>
              {dob ? (
                <div>
                  <dt>{t("admissionRegisterUi.dateOfBirth")}</dt>
                  <dd>{dob}</dd>
                </div>
              ) : null}
            </dl>
            <button type="button" className="fayeda-panel__link" onClick={reset}>
              {t("studentRegisterUi.useDifferentId")}
            </button>
          </div>
        </div>
      ) : step === "idle" ? (
        <>
          <label className="fayeda-panel__label" htmlFor="fayeda-id">
            {t("studentRegisterUi.fanOrFcn")}
          </label>
          <input
            id="fayeda-id"
            className="auth-input auth-input--login auth-input--login-plain fayeda-panel__input"
            placeholder={t("studentRegisterUi.fanFcnPlaceholder")}
            inputMode="numeric"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value.replace(/\D/g, ""))}
            maxLength={16}
          />
          <button
            type="button"
            className="auth-page-submit fayeda-panel__submit"
            disabled={busy || identifier.length < 12}
            onClick={() => void send()}
          >
            {busy ? t("studentRegisterUi.sending") : t("studentRegisterUi.sendCode")}
          </button>
        </>
      ) : (
        <>
          <p className="fayeda-panel__sent">
            {t("studentRegisterUi.codeSentTo", { phone: maskedPhone })}
          </p>
          <input
            className="auth-input auth-input--login auth-input--login-plain fayeda-panel__input"
            placeholder={t("studentRegisterUi.codePlaceholder")}
            inputMode="numeric"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            maxLength={6}
          />
          <button
            type="button"
            className="auth-page-submit fayeda-panel__submit"
            disabled={busy || code.length !== 6}
            onClick={() => void verify()}
          >
            {busy ? t("studentRegisterUi.verifying") : t("studentRegisterUi.verify")}
          </button>
        </>
      )}
    </section>
  );
}
