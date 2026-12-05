/** Ethiopian Birr, written as ETB. The symbol mark is not widely recognized. */
export function BirrSymbol({
  className,
  bold = false,
  label = true,
}: {
  size?: number;
  className?: string;
  bold?: boolean;
  /** Hide the code where the control already says ETB. */
  label?: boolean;
}) {
  if (!label) return null;

  const classes = ["bill-birr", bold ? "bill-birr--bold" : "", className]
    .filter(Boolean)
    .join(" ");

  return (
    <span className={classes}>
      <span className="bill-birr__code">ETB</span>
    </span>
  );
}