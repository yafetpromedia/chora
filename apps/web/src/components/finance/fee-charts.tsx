"use client";

import { useId } from "react";
import { useLocale } from "@/components/i18n/locale-provider";
import { formatEtbNumber, formatEtbPlain } from "@/lib/currency";
import type { FinanceAnalytics } from "@/lib/finance";
import type { BillingSummary } from "@/lib/platform-billing";

const W = 640;
const H = 228;
const PAD = { t: 18, r: 18, b: 34, l: 44 };

function monthLabel(key: string, locale: string) {
  const [year, month] = key.split("-").map(Number);
  if (!year || !month) return key;
  return new Date(year, month - 1, 1).toLocaleDateString(
    locale === "am" ? "am-ET" : undefined,
    { month: "short" },
  );
}

function compactAmount(value: number) {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `${Math.round(value / 1000)}k`;
  if (abs >= 1000) return `${(value / 1000).toFixed(1)}k`;
  if (abs > 0 && abs < 10 && !Number.isInteger(value)) {
    return formatEtbNumber(value, { maximumFractionDigits: 1 });
  }
  return formatEtbNumber(value, { maximumFractionDigits: 0 });
}

function axisTicks(max: number, innerH: number, prefix = "") {
  return [0, 0.5, 1].map((ratio) => ({
    ratio,
    y: PAD.t + innerH - ratio * innerH,
    label: `${prefix}${compactAmount(max * ratio)}`,
  }));
}

function smoothLine(pts: { x: number; y: number }[]) {
  if (pts.length === 0) return "";
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
  let d = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i];
    const b = pts[i + 1];
    const mx = (a.x + b.x) / 2;
    d += ` C ${mx} ${a.y}, ${mx} ${b.y}, ${b.x} ${b.y}`;
  }
  return d;
}

function areaFromLine(pts: { x: number; y: number }[]) {
  if (pts.length === 0) return "";
  const bottom = H - PAD.b;
  return `${smoothLine(pts)} L ${pts[pts.length - 1].x} ${bottom} L ${pts[0].x} ${bottom} Z`;
}

export function CollectionAreaChart({
  points,
  ariaLabel,
  emptyText,
  valueSuffix = "",
  valuePrefix = "",
}: {
  points: { label: string; value: number }[];
  ariaLabel: string;
  emptyText: string;
  valueSuffix?: string;
  valuePrefix?: string;
}) {
  const fillId = useId().replace(/:/g, "");
  const hasData = points.some((p) => p.value > 0);
  const max = Math.max(hasData ? 0 : 1, ...points.map((p) => p.value), hasData ? 1 : 0);
  const innerW = W - PAD.l - PAD.r;
  const innerH = H - PAD.t - PAD.b;
  const pts = points.map((p, i) => ({
    x: PAD.l + (points.length <= 1 ? innerW / 2 : (i / (points.length - 1)) * innerW),
    y: PAD.t + innerH - (max > 0 ? (p.value / max) * innerH : 0),
    ...p,
  }));
  const ticks = hasData ? axisTicks(max, innerH, valuePrefix) : [];
  const baseline = PAD.t + innerH;

  return (
    <div className="fee-dash__chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel} className="fee-dash__svg">
        <defs>
          <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#14b8a6" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#14b8a6" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <line className="fee-dash__axis" x1={PAD.l} y1={baseline} x2={W - PAD.r} y2={baseline} />
        {ticks.map((tick) =>
          tick.ratio === 0 ? null : (
            <g key={tick.ratio}>
              <line className="fee-dash__grid" x1={PAD.l} y1={tick.y} x2={W - PAD.r} y2={tick.y} />
              <text className="fee-dash__tick" x={PAD.l - 8} y={tick.y + 4} textAnchor="end">
                {tick.label}
              </text>
            </g>
          ),
        )}
        {hasData ? (
          <>
            <path d={areaFromLine(pts)} fill={`url(#${fillId})`} />
            <path d={smoothLine(pts)} className="fee-dash__line" />
            {pts.map((p, i) => (
              <g key={`pt-${i}`}>
                <circle cx={p.x} cy={p.y} r="4.5" className="fee-dash__dot" />
                <title>
                  {p.label}: {valuePrefix}
                  {compactAmount(p.value)}
                  {valueSuffix}
                </title>
              </g>
            ))}
          </>
        ) : (
          <text className="fee-dash__plot-empty" x={(PAD.l + W - PAD.r) / 2} y={PAD.t + innerH / 2} textAnchor="middle">
            {emptyText}
          </text>
        )}
        {pts.map((p, i) => (
          <text key={`x-${i}`} className="fee-dash__xlabel" x={p.x} y={H - 10} textAnchor="middle">
            {p.label}
          </text>
        ))}
      </svg>
    </div>
  );
}

export function GroupedColumnChart({
  points,
  ariaLabel,
  emptyText,
  seriesA,
  seriesB,
  valuePrefix = "",
}: {
  points: { label: string; a: number; b: number }[];
  ariaLabel: string;
  emptyText: string;
  seriesA: string;
  seriesB: string;
  valuePrefix?: string;
}) {
  const hasData = points.some((p) => p.a > 0 || p.b > 0);
  const max = Math.max(hasData ? 0 : 1, ...points.flatMap((p) => [p.a, p.b]), hasData ? 1 : 0);
  const innerW = W - PAD.l - PAD.r;
  const innerH = H - PAD.t - PAD.b;
  const slot = points.length > 0 ? innerW / points.length : innerW;
  const ticks = hasData ? axisTicks(max, innerH, valuePrefix) : [];
  const baseline = PAD.t + innerH;

  return (
    <div className="fee-dash__chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel} className="fee-dash__svg">
        <line className="fee-dash__axis" x1={PAD.l} y1={baseline} x2={W - PAD.r} y2={baseline} />
        {ticks.map((tick) =>
          tick.ratio === 0 ? null : (
            <g key={tick.ratio}>
              <line className="fee-dash__grid" x1={PAD.l} y1={tick.y} x2={W - PAD.r} y2={tick.y} />
              <text className="fee-dash__tick" x={PAD.l - 8} y={tick.y + 4} textAnchor="end">
                {tick.label}
              </text>
            </g>
          ),
        )}
        {!hasData ? (
          <text className="fee-dash__plot-empty" x={(PAD.l + W - PAD.r) / 2} y={PAD.t + innerH / 2} textAnchor="middle">
            {emptyText}
          </text>
        ) : null}
        {points.map((p, i) => {
          const x = PAD.l + i * slot + slot / 2;
          const barW = Math.min(16, slot * 0.22);
          const hA = max > 0 ? (p.a / max) * innerH : 0;
          const hB = max > 0 ? (p.b / max) * innerH : 0;
          const peak = Math.max(hA, hB);
          const same = p.a === p.b && p.a > 0;
          return (
            <g key={`col-${i}`}>
              <rect
                x={x - barW - 3}
                y={baseline - hA}
                width={barW}
                height={hA}
                rx="5"
                className="fee-dash__bar fee-dash__bar--a"
              >
                <title>
                  {seriesA} {p.label}: {valuePrefix}
                  {compactAmount(p.a)}
                </title>
              </rect>
              <rect
                x={x + 3}
                y={baseline - hB}
                width={barW}
                height={hB}
                rx="5"
                className="fee-dash__bar fee-dash__bar--b"
              >
                <title>
                  {seriesB} {p.label}: {valuePrefix}
                  {compactAmount(p.b)}
                </title>
              </rect>
              {peak > 18 ? (
                <text className="fee-dash__bar-label" x={x} y={baseline - peak - 8} textAnchor="middle">
                  {valuePrefix}
                  {compactAmount(same ? p.a : Math.max(p.a, p.b))}
                </text>
              ) : null}
              <text className="fee-dash__xlabel" x={x} y={H - 10} textAnchor="middle">
                {p.label}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="fee-dash__legend">
        <span>
          <i className="fee-dash__swatch fee-dash__swatch--a" /> {seriesA}
        </span>
        <span>
          <i className="fee-dash__swatch fee-dash__swatch--b" /> {seriesB}
        </span>
      </div>
    </div>
  );
}

const STATUS_COLORS: Record<string, string> = {
  collected: "#0f766e",
  PENDING: "#94a3b8",
  PARTIAL: "#f59e0b",
  OVERDUE: "#ef4444",
  PAID: "#14b8a6",
  SCHOLARSHIP: "#6366f1",
  DRAFT: "#94a3b8",
  SENT: "#0ea5e9",
  PAID_INV: "#0f766e",
  OVERDUE_INV: "#ef4444",
};

export function MixDonut({
  segments,
  center,
  caption,
}: {
  segments: { key: string; label: string; value: number; color?: string }[];
  center: string;
  caption: string;
}) {
  const total = segments.reduce((sum, seg) => sum + seg.value, 0);
  const r = 54;
  const c = 2 * Math.PI * r;
  let offset = 0;
  const visible = segments.filter((seg) => seg.value > 0);

  return (
    <div className="fee-dash__donut-wrap">
      <div className="fee-dash__donut">
        <svg viewBox="0 0 160 160" role="img" aria-label={caption}>
          <circle cx="80" cy="80" r={r} fill="none" stroke="#e2e8f0" strokeWidth="16" />
          {visible.map((seg) => {
            const len = total > 0 ? (seg.value / total) * c : 0;
            const node = (
              <circle
                key={seg.key}
                cx="80"
                cy="80"
                r={r}
                fill="none"
                stroke={seg.color ?? STATUS_COLORS[seg.key] ?? "#0f766e"}
                strokeWidth="16"
                strokeDasharray={`${len} ${c - len}`}
                strokeDashoffset={-offset}
                transform="rotate(-90 80 80)"
              >
                <title>
                  {seg.label}: {compactAmount(seg.value)}
                </title>
              </circle>
            );
            offset += len;
            return node;
          })}
        </svg>
        <div className="fee-dash__donut-center">
          <strong>{center}</strong>
          <span>{caption}</span>
        </div>
      </div>
      <ul className="fee-dash__legend fee-dash__legend--stack">
        {segments.map((seg) => (
          <li key={seg.key}>
            <i
              className="fee-dash__swatch"
              style={{ background: seg.color ?? STATUS_COLORS[seg.key] ?? "#0f766e" }}
            />
            <span>{seg.label}</span>
            <strong>{compactAmount(seg.value)}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CompareBars({
  rows,
  aLabel,
  bLabel,
}: {
  rows: { label: string; a: number; b: number }[];
  aLabel: string;
  bLabel: string;
}) {
  const max = Math.max(1, ...rows.flatMap((row) => [row.a, row.b]));
  if (rows.length === 0) return null;
  return (
    <div className="fee-dash__bars">
      <div className="fee-dash__legend">
        <span>
          <i className="fee-dash__swatch fee-dash__swatch--a" /> {aLabel}
        </span>
        <span>
          <i className="fee-dash__swatch fee-dash__swatch--b" /> {bLabel}
        </span>
      </div>
      <ul>
        {rows.map((row) => (
          <li key={row.label}>
            <div className="fee-dash__bar-head">
              <span>{row.label}</span>
              <strong>
                {compactAmount(row.b)} / {compactAmount(row.a)}
              </strong>
            </div>
            <div className="fee-dash__track">
              <span style={{ width: `${(row.a / max) * 100}%` }} />
              <span style={{ width: `${(row.b / max) * 100}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function statusLabel(status: string, t: (key: string) => string) {
  if (status === "PENDING") return t("adminFinanceUi.statusPending");
  if (status === "PARTIAL") return t("adminFinanceUi.statusPartial");
  if (status === "PAID") return t("adminFinanceUi.statusPaid");
  if (status === "OVERDUE") return t("adminFinanceUi.statusOverdue");
  if (status === "SCHOLARSHIP") return t("adminFinanceUi.statusScholarship");
  return status;
}

export function FeeManagementDashboard({ analytics }: { analytics: FinanceAnalytics }) {
  const { t, locale } = useLocale();
  const months = (analytics.monthlyCollections ?? []).map((row) => ({
    label: monthLabel(row.month, locale),
    value: row.collectedCents / 100,
  }));
  const total = analytics.collectedCents + analytics.outstandingCents;
  const rate = total > 0 ? Math.round((analytics.collectedCents / total) * 100) : 0;
  const owed = (analytics.byStatus ?? []).filter(
    (row) => row.balanceCents > 0 && row.status !== "PAID",
  );
  const segments = [
    {
      key: "collected",
      label: t("adminFinanceUi.dashCollected"),
      value: analytics.collectedCents / 100,
      color: "#0f766e",
    },
    ...owed.map((row) => ({
      key: row.status,
      label: statusLabel(row.status, t),
      value: row.balanceCents / 100,
    })),
  ];
  const typeRows = (analytics.byFeeType ?? []).map((row) => ({
    label: row.name,
    a: row.dueCents / 100,
    b: row.collectedCents / 100,
  }));
  const windowCents = (analytics.monthlyCollections ?? []).reduce(
    (sum, row) => sum + row.collectedCents,
    0,
  );

  return (
    <section className="fee-dash" aria-label={t("adminFinanceUi.dashTrend")}>
      <article className="fee-dash__card fee-dash__card--wide">
        <header className="fee-dash__head">
          <div>
            <h3>{t("adminFinanceUi.dashTrend")}</h3>
            <p>{t("adminFinanceUi.dashTrendSub")}</p>
          </div>
          <div className="fee-dash__metric">
            <strong>{formatEtbPlain(windowCents, { maximumFractionDigits: 0 })}</strong>
            <span>{t("adminFinanceUi.dashWindowTotal")}</span>
          </div>
        </header>
        <CollectionAreaChart
          points={months}
          ariaLabel={t("adminFinanceUi.dashTrend")}
          emptyText={t("adminFinanceUi.dashEmptyTrend")}
        />
      </article>
      <article className="fee-dash__card">
        <header className="fee-dash__head">
          <div>
            <h3>{t("adminFinanceUi.dashMix")}</h3>
            <p>{t("adminFinanceUi.dashMixSub")}</p>
          </div>
          <div className="fee-dash__metric">
            <strong>{total > 0 ? `${rate}%` : "—"}</strong>
            <span>{t("adminFinanceUi.dashCollected")}</span>
          </div>
        </header>
        {total <= 0 ? (
          <div className="fee-dash__stats">
            <div className="fee-dash__stat">
              <span>{t("adminFinanceUi.dashCollected")}</span>
              <strong>{formatEtbPlain(0, { maximumFractionDigits: 0 })}</strong>
            </div>
            <div className="fee-dash__stat">
              <span>{t("adminFinanceUi.dashOutstanding")}</span>
              <strong>{formatEtbPlain(0, { maximumFractionDigits: 0 })}</strong>
            </div>
          </div>
        ) : (
          <MixDonut
            segments={segments}
            center={`${rate}%`}
            caption={t("adminFinanceUi.dashCollected")}
          />
        )}
      </article>
      <article className="fee-dash__card">
        <header className="fee-dash__head">
          <div>
            <h3>{t("adminFinanceUi.dashTypes")}</h3>
            <p>{t("adminFinanceUi.dashTypesSub")}</p>
          </div>
        </header>
        {typeRows.length === 0 ? (
          <div className="fee-dash__zero">
            <strong>{formatEtbPlain(0, { maximumFractionDigits: 0 })}</strong>
            <p>{t("adminFinanceUi.dashEmptyTypes")}</p>
          </div>
        ) : (
          <CompareBars
            rows={typeRows}
            aLabel={t("adminFinanceUi.dashBilled")}
            bLabel={t("adminFinanceUi.dashCollected")}
          />
        )}
      </article>
    </section>
  );
}

export function TenantBillingDashboard({ summary }: { summary: BillingSummary }) {
  const { t, locale } = useLocale();
  const months = (summary.monthly ?? []).map((row) => ({
    label: monthLabel(row.month, locale),
    a: row.invoicedUsd,
    b: row.paidUsd,
  }));
  const invoiceSegments = [
    { key: "DRAFT", label: t("platformUi.billingStatusDraft"), value: summary.invoices.draft },
    { key: "SENT", label: t("platformUi.billingStatusSent"), value: summary.invoices.sent },
    { key: "PAID_INV", label: t("platformUi.billingStatusPaid"), value: summary.invoices.paid, color: "#0f766e" },
    { key: "OVERDUE_INV", label: t("platformUi.billingStatusOverdue"), value: summary.invoices.overdue, color: "#ef4444" },
  ];
  const invoiceTotal = invoiceSegments.reduce((sum, row) => sum + row.value, 0);
  const paidRate =
    invoiceTotal > 0 ? Math.round((summary.invoices.paid / invoiceTotal) * 100) : 0;
  const planMax = Math.max(1, ...(summary.mrrByPlan ?? []).map((row) => row.mrrUsd));
  const paidWindow = (summary.monthly ?? []).reduce((sum, row) => sum + row.paidUsd, 0);

  return (
    <section className="fee-dash" aria-label={t("platformUi.billingCashflow")}>
      <article className="fee-dash__card fee-dash__card--wide">
        <header className="fee-dash__head">
          <div>
            <h3>{t("platformUi.billingCashflow")}</h3>
            <p>{t("platformUi.billingCashflowSub")}</p>
          </div>
          <div className="fee-dash__metric">
            <strong>${paidWindow.toLocaleString()}</strong>
            <span>{t("platformUi.billingPaidSeries")}</span>
          </div>
        </header>
        <GroupedColumnChart
          points={months}
          ariaLabel={t("platformUi.billingCashflow")}
          emptyText={t("platformUi.billingCashflowEmpty")}
          seriesA={t("platformUi.billingInvoiced")}
          seriesB={t("platformUi.billingPaidSeries")}
          valuePrefix="$"
        />
      </article>
      <article className="fee-dash__card">
        <header className="fee-dash__head">
          <div>
            <h3>{t("platformUi.billingInvoiceMix")}</h3>
            <p>
              {summary.invoices.paid} {t("platformUi.billingStatusPaid").toLowerCase()} · {invoiceTotal}
            </p>
          </div>
          <div className="fee-dash__metric">
            <strong>{invoiceTotal > 0 ? `${paidRate}%` : "—"}</strong>
            <span>{t("platformUi.billingStatusPaid")}</span>
          </div>
        </header>
        <MixDonut
          segments={invoiceSegments}
          center={invoiceTotal > 0 ? `${paidRate}%` : "—"}
          caption={t("platformUi.billingStatusPaid")}
        />
      </article>
      <article className="fee-dash__card">
        <header className="fee-dash__head">
          <div>
            <h3>{t("platformUi.billingMrrByPlan")}</h3>
            <p>{t("platformUi.billingMrrByPlanSub")}</p>
          </div>
          <div className="fee-dash__metric">
            <strong>${summary.mrrUsd.toLocaleString()}</strong>
            <span>{t("platformUi.billingPerMonth")}</span>
          </div>
        </header>
        <ul className="fee-dash__mrr">
          {(summary.mrrByPlan ?? []).map((row) => {
            const width =
              row.mrrUsd > 0 ? (row.mrrUsd / planMax) * 100 : row.schools > 0 ? 8 : 0;
            return (
              <li key={row.plan}>
                <div className="fee-dash__bar-head">
                  <span>{row.plan.charAt(0) + row.plan.slice(1).toLowerCase()}</span>
                  <strong>
                    ${row.mrrUsd.toLocaleString()}
                    {t("platformUi.billingPerMonth")} ·{" "}
                    {row.schools === 1
                      ? t("platformUi.billingSchoolOne")
                      : t("platformUi.billingSchoolCount", { count: row.schools })}
                  </strong>
                </div>
                <div className="fee-dash__track">
                  <span
                    className={row.mrrUsd > 0 ? undefined : "fee-dash__track-fill--muted"}
                    style={{ width: `${width}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      </article>
    </section>
  );
}
