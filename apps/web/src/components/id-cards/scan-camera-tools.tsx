"use client";

import { useEffect, useState } from "react";
import { useLocale } from "@/components/i18n/locale-provider";
import {
  readScanCameraExtras,
  setScanCameraTorch,
  setScanCameraZoom,
} from "@/lib/id-card-scanner";

type Props = {
  elementId: string;
  active: boolean;
};

export function ScanCameraTools({ elementId, active }: Props) {
  const { t } = useLocale();
  const [zoom, setZoom] = useState<ReturnType<typeof readScanCameraExtras>["zoom"]>(null);
  const [zoomValue, setZoomValue] = useState(1);
  const [torch, setTorch] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  useEffect(() => {
    if (!active) {
      setZoom(null);
      setTorch(false);
      setTorchOn(false);
      return;
    }
    let cancelled = false;
    const read = () => {
      if (cancelled) return;
      const extras = readScanCameraExtras(elementId);
      setZoom(extras.zoom);
      if (extras.zoom) setZoomValue(extras.zoom.value);
      setTorch(extras.torch);
      setTorchOn(extras.torchOn);
    };
    const first = window.setTimeout(read, 350);
    const again = window.setTimeout(read, 900);
    return () => {
      cancelled = true;
      window.clearTimeout(first);
      window.clearTimeout(again);
    };
  }, [active, elementId]);

  if (!active || (!zoom && !torch)) return null;

  return (
    <div className="scan-tools">
      {zoom ? (
        <label className="scan-tools__zoom">
          <span>{t("scanCameraUi.zoom")}</span>
          <input
            type="range"
            min={zoom.min}
            max={zoom.max}
            step={zoom.step}
            value={zoomValue}
            aria-label={t("scanCameraUi.zoom")}
            onChange={(e) => {
              const next = Number(e.target.value);
              setZoomValue(next);
              void setScanCameraZoom(elementId, next).catch(() => undefined);
            }}
          />
        </label>
      ) : null}
      {torch ? (
        <button
          type="button"
          className={`scan-tools__flash${torchOn ? " is-on" : ""}`}
          aria-pressed={torchOn}
          onClick={() => {
            const next = !torchOn;
            setTorchOn(next);
            void setScanCameraTorch(elementId, next).catch(() => setTorchOn(false));
          }}
        >
          {torchOn ? t("scanCameraUi.flashOn") : t("scanCameraUi.flash")}
        </button>
      ) : null}
    </div>
  );
}
