"use client";

import { useEffect, useState } from "react";
import { useLocale } from "@/components/i18n/locale-provider";
import { Reveal } from "@/components/motion/reveal";
import { BRAND_LOGO_SRC, BRAND_NAME } from "@/lib/brand";
import {
  PRODUCT_DOCS_FALLBACK_PATH,
  PRODUCT_DOCS_FILENAME,
  productDocsDownloadUrl,
  resolveProductDocsUrl,
} from "@/lib/product-docs";
import { getPublicPlatformConfig } from "@/lib/public-platform-config";

const DOC_BENEFIT_KEYS = [
  "landing.docsBenefit1",
  "landing.docsBenefit2",
  "landing.docsBenefit3",
] as const;

function DocumentCover({ thumbnailSrc }: { thumbnailSrc?: string | null }) {
  const { t } = useLocale();

  return (
    <div className="lp3-docs-band__cover" aria-hidden>
      {thumbnailSrc ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={thumbnailSrc} alt="" />
      ) : (
        <div className="lp3-docs-band__cover-art">
          <div className="lp3-docs-band__cover-top">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={BRAND_LOGO_SRC} alt="" width={28} height={28} />
            <span>{BRAND_NAME}</span>
          </div>
          <p>{t("landing.docsCoverKicker")}</p>
          <strong>{t("landing.docsCoverTitle")}</strong>
        </div>
      )}
    </div>
  );
}

export function LandingDocsBand() {
  const { t } = useLocale();
  const [docsUrl, setDocsUrl] = useState(PRODUCT_DOCS_FALLBACK_PATH);
  const [docsThumb, setDocsThumb] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getPublicPlatformConfig()
      .then((cfg) => {
        if (cancelled) return;
        setDocsUrl(resolveProductDocsUrl(cfg.productDocsUrl));
        setDocsThumb(cfg.productDocsThumbnailUrl?.trim() || null);
      })
      .catch(() => {
        /* keep fallback */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="lp3-docs-band" aria-labelledby="docs-band-heading">
      <div className="lp3-container">
        <Reveal>
          <article className="lp3-docs-band__panel">
            <DocumentCover thumbnailSrc={docsThumb} />
            <div className="lp3-docs-band__copy">
              <p className="lp3-eyebrow">{t("landing.docsKind")}</p>
              <h2 id="docs-band-heading">{t("landing.docsTitle")}</h2>
              <p>{t("landing.docsDesc")}</p>
              <ul className="lp3-docs-band__checks">
                {DOC_BENEFIT_KEYS.map((key) => (
                  <li key={key}>{t(key)}</li>
                ))}
              </ul>
            </div>
            <div className="lp3-docs-band__actions">
              <a
                href={productDocsDownloadUrl(docsUrl)}
                className="lp3-btn lp3-btn--primary"
                download={PRODUCT_DOCS_FILENAME}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t("landing.downloadDocsAria")}
              >
                {t("landing.downloadDocs")}
              </a>
              <a
                href={docsUrl}
                className="lp3-btn lp3-btn--ghost"
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t("landing.viewDocsAria")}
              >
                {t("landing.viewDocs")}
              </a>
            </div>
          </article>
        </Reveal>
      </div>
    </section>
  );
}
