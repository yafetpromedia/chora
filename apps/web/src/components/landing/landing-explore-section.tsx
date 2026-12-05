"use client";

import { useLocale } from "@/components/i18n/locale-provider";
import { DemoVideoPlayer } from "@/components/landing/demo-video-player";
import { Reveal } from "@/components/motion/reveal";

export function LandingExploreSection() {
  const { t } = useLocale();

  return (
    <section id="explore" className="lp3-section lp3-section--explore" aria-labelledby="explore-heading">
      <div className="lp3-container">
        <Reveal>
          <div className="lp3-section__head lp3-section__head--center">
            <span className="lp3-eyebrow">{t("landing.exploreEyebrow")}</span>
            <h2 id="explore-heading" className="lp3-heading">
              {t("landing.exploreTitle")}
            </h2>
            <p className="lp3-lead lp3-lead--center">{t("landing.exploreLead")}</p>
          </div>
        </Reveal>

        <article className="lp3-explore-card lp3-explore-card--video">
          <div className="lp3-explore-card__copy">
            <h3>{t("landing.videoTitle")}</h3>
            <p>{t("landing.videoDesc")}</p>
          </div>
          <DemoVideoPlayer variant="showcase" showChapters={false} />
        </article>

        <Reveal>
          <p className="lp3-explore-trust">
            {t("landing.exploreTrustBefore")}{" "}
            <a href="https://awuddigitals.com" target="_blank" rel="noopener noreferrer">
              Awud Digitals
            </a>
            .
          </p>
        </Reveal>
      </div>
    </section>
  );
}