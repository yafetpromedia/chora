"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { downloadIdCardsPng } from "@/lib/id-card-png";

type Props = {
  name: string;
  label: string;
  busyLabel: string;
  className?: string;
  onError?: () => void;
  renderCard: () => ReactNode;
};

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCardPaint(root: ParentNode) {
  const started = Date.now();
  while (Date.now() - started < 2500) {
    const cards = root.querySelectorAll(".sid");
    const images = [...root.querySelectorAll("img")];
    const pending = images.some((img) => !img.complete);
    const qrLoading = root.querySelector(".sid__qr--loading");
    if (cards.length > 0 && !pending && !qrLoading) {
      await wait(40);
      return;
    }
    await wait(80);
  }
}

export function IdCardPngButton({
  name,
  label,
  busyLabel,
  className = "",
  onError,
  renderCard,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const onErrorRef = useRef(onError);
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    if (!armed || !hostRef.current) return;
    const root = hostRef.current;
    let cancel = false;
    void (async () => {
      try {
        await waitForCardPaint(root);
        if (cancel) return;
        await downloadIdCardsPng(root, name);
      } catch {
        if (!cancel) onErrorRef.current?.();
      } finally {
        if (!cancel) {
          setBusy(false);
          setArmed(false);
        }
      }
    })();
    return () => {
      cancel = true;
    };
  }, [armed, name]);

  return (
    <>
      <button
        type="button"
        className={`idcards-btn idcards-btn--ghost idcards-card__png${className ? ` ${className}` : ""}`}
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setArmed(true);
        }}
      >
        {busy ? busyLabel : label}
      </button>
      {armed ? (
        <div className="idcards-png-host no-print" ref={hostRef} aria-hidden>
          {renderCard()}
        </div>
      ) : null}
    </>
  );
}
