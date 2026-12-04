"use client";

import { useLocaleOptional } from "@/components/i18n/locale-provider";

/** Ethiopian Birr (ETB) currency symbol, with the word beside the mark. */
export function BirrSymbol({
  size = 22,
  className,
  bold = false,
  label = true,
}: {
  size?: number;
  className?: string;
  bold?: boolean;
  /** Hide the word where the control already says ETB. */
  label?: boolean;
}) {
  const locale = useLocaleOptional()?.locale ?? "en";
  const word = locale === "am" ? "ብር" : "birr";
  const classes = ["bill-birr", bold ? "bill-birr--bold" : "", className]
    .filter(Boolean)
    .join(" ");

  return (
    <span className={classes}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/currency/ethiopian-birr-symbol.png"
        alt=""
        width={size}
        height={size}
        className="bill-birr-mark"
        style={{ width: size, height: size, minWidth: size }}
        aria-hidden
        draggable={false}
      />
      {label ? <span className="bill-birr__word">{word}</span> : null}
    </span>
  );
}