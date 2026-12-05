"use client";

import { useEffect, useState } from "react";
import { useLocale } from "@/components/i18n/locale-provider";

const DISMISS_KEY = "chora-install-dismissed";

type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

function isStandalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIosSafari() {
  const ua = navigator.userAgent;
  const ios = /iphone|ipad|ipod/i.test(ua);
  const otherBrowser = /crios|fxios|edgios|opios/i.test(ua);
  return ios && !otherBrowser;
}

export function InstallChora() {
  const { t } = useLocale();
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [ios, setIos] = useState(false);
  const [help, setHelp] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    }
    if (isStandalone() || localStorage.getItem(DISMISS_KEY) === "1") return;
    setIos(isIosSafari());
    setReady(true);

    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPrompt);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    const onInstalled = () => {
      setPrompt(null);
      setReady(false);
    };
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (!ready || (!prompt && !ios)) return null;

  async function install() {
    if (!prompt) {
      setHelp((open) => !open);
      return;
    }
    await prompt.prompt();
    const choice = await prompt.userChoice;
    if (choice.outcome === "accepted") {
      setPrompt(null);
      setReady(false);
    }
  }

  function dismiss() {
    localStorage.setItem(DISMISS_KEY, "1");
    setReady(false);
  }

  return (
    <div className="chora-install">
      {help ? (
        <p className="chora-install__help" role="status">
          {t("common.installIos")}
        </p>
      ) : null}
      <div className="chora-install__bar">
        <button type="button" className="chora-install__btn" onClick={() => void install()}>
          <img src="/brand/chora-icon-192.png" alt="" width={22} height={22} />
          {t("common.installChora")}
        </button>
        <button type="button" className="chora-install__dismiss" onClick={dismiss} aria-label={t("common.dismiss")}>
          ×
        </button>
      </div>
    </div>
  );
}
