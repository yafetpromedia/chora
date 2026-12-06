"use client";

import { domToCanvas } from "modern-screenshot";

/** ISO/IEC 7810 ID-1 (CR80) at 600dpi: 85.6mm × 53.98mm. */
const CR80_W = 2022;
const CR80_H = 1275;

async function rasterize(el: HTMLElement) {
  const width = el.getBoundingClientRect().width || el.offsetWidth || 1;
  const shot = await domToCanvas(el, {
    scale: CR80_W / width,
    backgroundColor: "#ffffff",
  });

  const canvas = document.createElement("canvas");
  canvas.width = CR80_W;
  canvas.height = CR80_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not draw the card");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, CR80_W, CR80_H);

  const targetRatio = CR80_W / CR80_H;
  const shotRatio = shot.width / Math.max(shot.height, 1);
  let sx = 0;
  let sy = 0;
  let sw = shot.width;
  let sh = shot.height;
  if (shotRatio > targetRatio) {
    sw = shot.height * targetRatio;
    sx = (shot.width - sw) / 2;
  } else if (shotRatio < targetRatio) {
    sh = shot.width / targetRatio;
    sy = (shot.height - sh) / 2;
  }
  ctx.drawImage(shot, sx, sy, sw, sh, 0, 0, CR80_W, CR80_H);
  return canvas;
}

function downloadCanvas(canvas: HTMLCanvasElement, filename: string) {
  const link = document.createElement("a");
  link.download = filename;
  link.href = canvas.toDataURL("image/png");
  link.click();
}

function fileSlug(name: string) {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return slug || "id-card";
}

/** Save each visible card side as its own print-ready CR80 PNG. */
export async function downloadIdCardsPng(root: ParentNode, name: string) {
  const cards = [...root.querySelectorAll<HTMLElement>(".sid")];
  if (cards.length === 0) throw new Error("Could not draw the card");

  const slug = fileSlug(name);
  const sides = cards.length > 1 ? ["front", "back"] : ["front"];

  for (let i = 0; i < cards.length; i++) {
    const el = cards[i];
    const previousShadow = el.style.boxShadow;
    el.style.boxShadow = "none";
    try {
      const canvas = await rasterize(el);
      downloadCanvas(canvas, `${slug}-id-${sides[i] ?? String(i + 1)}.png`);
    } finally {
      el.style.boxShadow = previousShadow;
    }
  }
}
