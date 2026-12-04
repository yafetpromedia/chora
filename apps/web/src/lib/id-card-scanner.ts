import {
  Html5Qrcode,
  Html5QrcodeSupportedFormats,
} from "html5-qrcode";

/** QR + CODE128 so both faces of the printed ID card work with the camera. */
export const ID_CARD_SCAN_FORMATS = [
  Html5QrcodeSupportedFormats.QR_CODE,
  Html5QrcodeSupportedFormats.CODE_128,
];

export function createIdCardScanner(elementId: string): Html5Qrcode {
  return new Html5Qrcode(elementId, {
    formatsToSupport: ID_CARD_SCAN_FORMATS,
    verbose: false,
  });
}

type ZoomRange = { min: number; max: number; step: number };

type TrackExtras = MediaTrackCapabilities & {
  torch?: boolean;
  zoom?: number | { min?: number; max?: number; step?: number };
};

type TrackSettings = MediaTrackSettings & {
  torch?: boolean;
  zoom?: number;
};

export type ScanCameraExtras = {
  zoom: (ZoomRange & { value: number }) | null;
  torch: boolean;
  torchOn: boolean;
};

function scanVideoTrack(elementId: string) {
  const video = document.getElementById(elementId)?.querySelector("video");
  const stream = video?.srcObject;
  if (!(stream instanceof MediaStream)) return null;
  return stream.getVideoTracks()[0] ?? null;
}

export function readScanCameraExtras(elementId: string): ScanCameraExtras {
  const track = scanVideoTrack(elementId);
  const caps = (track?.getCapabilities?.() ?? {}) as TrackExtras;
  const settings = (track?.getSettings?.() ?? {}) as TrackSettings;
  const raw = caps.zoom;
  const range =
    raw && typeof raw === "object"
      ? {
          min: raw.min ?? 1,
          max: raw.max ?? raw.min ?? 1,
          step: raw.step && raw.step > 0 ? raw.step : 0.1,
        }
      : null;
  const zoom =
    range && range.max > range.min + 0.01
      ? {
          ...range,
          value:
            typeof settings.zoom === "number"
              ? Math.min(range.max, Math.max(range.min, settings.zoom))
              : range.min,
        }
      : null;
  return {
    zoom,
    torch: caps.torch === true,
    torchOn: settings.torch === true,
  };
}

export async function setScanCameraZoom(elementId: string, zoom: number) {
  const track = scanVideoTrack(elementId);
  if (!track) return;
  await track.applyConstraints({
    advanced: [{ zoom } as MediaTrackConstraintSet],
  });
}

export async function setScanCameraTorch(elementId: string, on: boolean) {
  const track = scanVideoTrack(elementId);
  if (!track) return;
  await track.applyConstraints({
    advanced: [{ torch: on } as MediaTrackConstraintSet],
  });
}

/** Wide box reads linear barcodes; tall enough for QR on the card back. */
export const ID_CARD_CAMERA_CONFIG = {
  fps: 12,
  qrbox: (viewfinderWidth: number, viewfinderHeight: number) => {
    const width = Math.floor(Math.min(viewfinderWidth * 0.88, 300));
    const height = Math.floor(
      Math.min(Math.max(viewfinderHeight * 0.42, 110), 200),
    );
    return { width, height };
  },
  aspectRatio: 1.777,
};
