"use client";

import type { ReactNode } from "react";
import { useLocale } from "@/components/i18n/locale-provider";
import { Reveal } from "@/components/motion/reveal";
import { AppStoreBadges } from "@/components/landing/app-store-badges";
import { DashIcon } from "@/components/dashboard/dash-icons";
import { EtbAmount } from "@/components/billing/etb-amount";
import { BRAND_NAME } from "@/lib/brand";

const PERK_KEYS = [
  "landing.perkQr",
  "landing.perkLang",
  "landing.perkChapa",
  "landing.perkFeed",
] as const;

const SCHOOL = "Awud Institute of Technology and Innovation (AITI)";

function PhoneFrame({
  variant,
  children,
}: {
  variant: "back" | "front";
  children: ReactNode;
}) {
  return (
    <div className={`lp3-phone lp3-phone--${variant}`}>
      <div className="lp3-phone__shadow" aria-hidden />
      <div className="lp3-phone__frame">
        <span className="lp3-phone__btn lp3-phone__btn--silent" aria-hidden />
        <span className="lp3-phone__btn lp3-phone__btn--vol-up" aria-hidden />
        <span className="lp3-phone__btn lp3-phone__btn--vol-down" aria-hidden />
        <span className="lp3-phone__btn lp3-phone__btn--power" aria-hidden />
        <div className="lp3-phone__bezel" aria-hidden />
        <div className="lp3-phone__island" aria-hidden>
          <span className="lp3-phone__island-cam" />
        </div>
        <div className="lp3-phone__screen">
          <div className="lp3-phone__status">
            <span>9:41</span>
            <span className="lp3-phone__status-icons" aria-hidden>
              <i />
              <i />
              <i />
            </span>
          </div>
          {children}
        </div>
        <div className="lp3-phone__home-bar" aria-hidden />
      </div>
    </div>
  );
}

export function LandingAppSection() {
  const { t } = useLocale();

  return (
    <section id="app" className="lp3-app">
      <div className="lp3-container">
        <Reveal>
          <div className="lp3-app__panel">
            <div className="lp3-app__copy">
              <span className="lp3-eyebrow">{t("landing.mobileApp")}</span>
              <h2 className="lp3-heading">
                {t("landing.appTitle", { brand: BRAND_NAME })}
              </h2>
              <p className="lp3-lead">{t("landing.appLead")}</p>
              <ul className="lp3-app__list">
                {PERK_KEYS.map((key) => (
                  <li key={key}>{t(key)}</li>
                ))}
              </ul>
              <AppStoreBadges variant="dark" className="lp3-app__stores" />
            </div>

            <div className="lp3-app__phones" aria-hidden>
              <div className="lp3-app__phones-glow" />
              <div className="lp3-app__phones-ring" />

              <PhoneFrame variant="back">
                <div className="lp3-live lp3-live--id">
                  <div className="lp3-fit">
                    <div className="tid-page sid-portal lp3-fit__sheet">
                      <div className="lp3-fit__pagehead">
                        <strong>{t("pageTitles.Campus ID card")}</strong>
                        <span>
                          {t("pageSubtitles.Official student identification for your school")}
                        </span>
                      </div>
                      <header className="tid-hero">
                        <div className="tid-hero__main">
                          <div className="tid-hero__brand">
                            <span className="tid-hero__chip">{t("idCardPortal.studentIdChip")}</span>
                            <span className="tid-hero__icon" aria-hidden>
                              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <rect x="2" y="5" width="20" height="14" rx="2" />
                                <circle cx="8" cy="12" r="2" />
                                <path d="M14 10h4M14 14h4" />
                              </svg>
                            </span>
                          </div>
                          <h2 className="tid-hero__title">Yafet Tesfaye Tesfaye</h2>
                          <p className="tid-hero__sub">
                            {t("idCardPortal.classAndValid", {
                              classLabel: "Grade 11 · Natural B",
                              date: "2026-2027",
                            })}
                          </p>
                        </div>
                        <div className="tid-hero__stats">
                          <div className="tid-stat">
                            <span className="tid-stat__value">STU-DG82VJMC</span>
                            <span className="tid-stat__label">{t("idCardPortal.studentIdLabel")}</span>
                          </div>
                          <div className="tid-stat">
                            <span className="tid-stat__value">LQJ9AJWA</span>
                            <span className="tid-stat__label">{t("idCardPortal.cardCode")}</span>
                          </div>
                          <div className="tid-stat">
                            <span className="tid-stat__value">2026/2027</span>
                            <span className="tid-stat__label">{t("idCardPortal.academicYear")}</span>
                          </div>
                        </div>
                      </header>
                      <div className="sid-portal__tips">
                        <article className="sid-portal__tip">
                          <span className="sid-portal__tip-icon" aria-hidden>
                            <DashIcon name="attendance" className="dash-icon--sm" />
                          </span>
                          <div>
                            <strong>{t("idCardPortal.tipGateClassTitle")}</strong>
                            <p>{t("idCardPortal.tipGateClassStudent")}</p>
                          </div>
                        </article>
                        <article className="sid-portal__tip">
                          <span className="sid-portal__tip-icon" aria-hidden>
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="18" height="18">
                              <rect x="3" y="3" width="7" height="7" />
                              <rect x="14" y="3" width="7" height="7" />
                              <rect x="3" y="14" width="7" height="7" />
                              <path d="M14 14h.01M17 14h.01M20 14h.01M14 17h.01M17 17h.01M20 17h.01M14 20h.01M17 20h.01M20 20h.01" />
                            </svg>
                          </span>
                          <div>
                            <strong>{t("idCardPortal.tipAttendanceScanTitle")}</strong>
                            <p>{t("idCardPortal.tipAttendanceScanStudent")}</p>
                          </div>
                        </article>
                        <article className="sid-portal__tip">
                          <span className="sid-portal__tip-icon" aria-hidden>
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="18" height="18">
                              <polyline points="6 9 6 2 18 2 18 9" />
                              <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                              <rect x="6" y="14" width="12" height="8" />
                            </svg>
                          </span>
                          <div>
                            <strong>{t("idCardPortal.tipPrintTitle")}</strong>
                            <p>{t("idCardPortal.tipPrintBody")}</p>
                          </div>
                        </article>
                      </div>
                      <section className="tid-card tid-card--actions">
                        <div className="tid-card__head">
                          <div>
                            <h3 className="tid-card__title">{t("idCardPortal.cardOptions")}</h3>
                            <p className="tid-card__sub">{t("idCardPortal.cardOptionsSub")}</p>
                          </div>
                        </div>
                        <div className="tid-actions">
                          <span className="tid-toggle">
                            <span className="tid-toggle__track" aria-hidden />
                            <span className="tid-toggle__label">{t("idCardPortal.showBack")}</span>
                          </span>
                          <span className="sid-portal__action-btns">
                            <span className="tid-btn tid-btn--ghost">{t("idCardPortal.fullView")}</span>
                            <span className="tid-btn tid-btn--ghost">{t("idCardPortal.downloadPng")}</span>
                          </span>
                        </div>
                      </section>
                    </div>
                  </div>
                </div>
              </PhoneFrame>

              <PhoneFrame variant="front">
                <div className="lp3-live lp3-live--parent">
                  <div className="lp3-fit">
                  <div className="par-home par-home--modern lp3-fit__sheet">
                    <header className="par-home__hero">
                      <div className="par-home__hero-glow" />
                      <div className="par-home__hero-inner">
                        <div className="par-home__hero-main">
                          <span className="par-home__hero-chip">{t("dash.today")}</span>
                          <h1 className="par-home__title">
                            {t("dash.childOverview", { name: "Yafet" })}
                          </h1>
                          <p className="par-home__sub">
                            {SCHOOL} · Grade 11 · Natural B. {t("dash.familyTrackSub")}
                          </p>
                        </div>
                        <div className="par-home__hero-stats">
                          <div className="par-home__hero-stat">
                            <strong>{t("landing.mockNotMarked")}</strong>
                            <span>{t("dash.today")}</span>
                          </div>
                          <div className="par-home__hero-stat">
                            <strong>97.5%</strong>
                            <span>{t("dash.average")}</span>
                          </div>
                          <div className="par-home__hero-stat">
                            <strong>
                              <EtbAmount amount={0} maximumFractionDigits={0} symbolSize={14} />
                            </strong>
                            <span>{t("dash.feesDue")}</span>
                          </div>
                          <div className="par-home__hero-stat par-home__hero-stat--accent">
                            <strong>4</strong>
                            <span>{t("dash.alerts")}</span>
                          </div>
                        </div>
                      </div>
                    </header>
                    <div className="par-child-bar par-child-bar--single">
                      <span className="par-child-bar__label">{t("common.child")}</span>
                      <strong className="par-child-bar__name">Yafet Tesfaye</strong>
                      <span className="par-child-bar__meta">Grade 11 · Natural B</span>
                    </div>
                    <section className="par-home__kpis">
                      <div className="par-home__kpi-card">
                        <span className="par-home__kpi-icon par-home__kpi-icon--green">
                          <DashIcon name="attendance" />
                        </span>
                        <div>
                          <p className="par-home__kpi-label">{t("dash.attendance")}</p>
                          <p className="par-home__kpi-value">92%</p>
                          <p className="par-home__kpi-hint">{t("dash.overallRate")}</p>
                        </div>
                      </div>
                      <div className="par-home__kpi-card">
                        <span className="par-home__kpi-icon par-home__kpi-icon--teal">
                          <DashIcon name="results" />
                        </span>
                        <div>
                          <p className="par-home__kpi-label">{t("dash.results")}</p>
                          <p className="par-home__kpi-value">97.5%</p>
                          <p className="par-home__kpi-hint">
                            {t("dash.publishedCount", { count: 2 })}
                          </p>
                        </div>
                      </div>
                      <div className="par-home__kpi-card">
                        <span className="par-home__kpi-icon par-home__kpi-icon--amber">
                          <DashIcon name="fees" />
                        </span>
                        <div>
                          <p className="par-home__kpi-label">{t("dash.fees")}</p>
                          <p className="par-home__kpi-value">
                            <EtbAmount amount={0} maximumFractionDigits={0} symbolSize={16} />
                          </p>
                          <p className="par-home__kpi-hint">{t("dash.upToDate")}</p>
                        </div>
                      </div>
                      <div className="par-home__kpi-card">
                        <span className="par-home__kpi-icon par-home__kpi-icon--slate">
                          <DashIcon name="calendar" />
                        </span>
                        <div>
                          <p className="par-home__kpi-label">{t("nav.Timetable")}</p>
                          <p className="par-home__kpi-value">{t("dash.timetableToday")}</p>
                          <p className="par-home__kpi-hint">{t("dash.classesSchedule")}</p>
                        </div>
                      </div>
                    </section>
                  </div>
                  </div>
                </div>
              </PhoneFrame>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}