import { AUTH_ROLE_KEY } from "@/lib/auth";

/** Remove boot splash so it cannot appear in print / PDF output. */
export function stripPreloaderFromDom() {
  if (typeof document === "undefined") return;
  document.querySelectorAll("#chora-preloader, .chora-preloader").forEach((el) => {
    el.remove();
  });
  document.documentElement.classList.add("sid-print-route");
  document.body.classList.add("sid-print-route");
}

/** Wait until images inside a root are loaded (or errored) before printing. */
export function waitForPrintAssets(root: ParentNode, timeoutMs = 5000): Promise<void> {
  const images = Array.from(root.querySelectorAll("img"));
  if (images.length === 0) return Promise.resolve();

  return new Promise<void>((resolve) => {
    let settled = false;
    let remaining = images.length;

    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      window.requestAnimationFrame(() => resolve());
    };

    const onOne = () => {
      remaining -= 1;
      if (remaining <= 0) finish();
    };

    const timer = window.setTimeout(finish, timeoutMs);

    for (const img of images) {
      if (img.complete) {
        onOne();
        continue;
      }
      img.addEventListener("load", onOne, { once: true });
      img.addEventListener("error", onOne, { once: true });
    }
  });
}

export function isPreloaderGone(): boolean {
  return !document.getElementById("chora-preloader") && !document.querySelector(".chora-preloader");
}

export function waitForPreloaderGone(timeoutMs = 4000): Promise<void> {
  stripPreloaderFromDom();
  if (isPreloaderGone()) return Promise.resolve();

  return new Promise((resolve) => {
    const start = Date.now();
    const tick = () => {
      stripPreloaderFromDom();
      if (isPreloaderGone() || Date.now() - start > timeoutMs) {
        resolve();
        return;
      }
      window.requestAnimationFrame(tick);
    };
    tick();
  });
}

/**
 * Long-edge duplex mirrors each row. The back of the left card lands on the
 * right of the back sheet, so empty slots stay in the grid.
 */
export function mirrorForLongEdgeDuplex<T>(items: T[], columns = 2): Array<T | null> {
  const out: Array<T | null> = [];
  const width = Math.max(1, columns);
  for (let i = 0; i < items.length; i += width) {
    const row: Array<T | null> = items.slice(i, i + width);
    while (row.length < width) row.push(null);
    out.push(...row.reverse());
  }
  return out;
}

/**
 * Print preview opens in its own tab, so router.back() has no history and does nothing.
 * Close that tab. If the browser will not close it, leave for the cards page.
 */
export function leavePrintPreview(kind: "student" | "teacher") {
  const role = window.localStorage.getItem(AUTH_ROLE_KEY);
  const fallback =
    kind === "teacher"
      ? role === "teacher"
        ? "/teacher/id-card"
        : "/admin/teachers/cards"
      : role === "student"
        ? "/student/id-card"
        : role === "parent"
          ? "/parent"
          : "/admin/students/cards";
  window.close();
  window.setTimeout(() => {
    if (window.closed) return;
    window.location.assign(fallback);
  }, 200);
}

export async function prepareAndPrint(root: ParentNode | null) {
  stripPreloaderFromDom();
  await waitForPreloaderGone();
  if (root) await waitForPrintAssets(root);
  stripPreloaderFromDom();
  await new Promise((r) => window.setTimeout(r, 180));
  window.print();
}
