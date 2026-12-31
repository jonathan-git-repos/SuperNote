import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { installWebBridgeIfNeeded } from "./lib/webBridge";

// Install the IndexedDB-backed PWA bridge automatically when running outside Electron (e.g. iPhone Safari / PWA).
const isWebPwa = installWebBridgeIfNeeded();

import App from "./App";
import { applyLanguage, isChinese } from "./lib/i18n";
import "@fontsource-variable/inter/opsz.css";
import "@fontsource-variable/inter/opsz-italic.css";
import "@fontsource-variable/newsreader/opsz.css";
import "@fontsource-variable/newsreader/opsz-italic.css";
import "@fontsource-variable/jetbrains-mono";
import "katex/dist/katex.min.css";
import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/frame.css";
import "./styles.css";
import "./theme-editorial.css";
import "./components/resize.css";
import "./components/pdf.css";
import "./mobile.css";

try {
  const savedTheme = window.localStorage.getItem("mila:theme") === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = savedTheme;
  document.documentElement.dataset.platform = window.mila?.platform || "web";
} catch {
  document.documentElement.dataset.theme = "light";
}

// Re-sync initial language after webBridge is installed.
const initialLang = window.mila?.language === "zh-CN" ? "zh-CN" : isChinese() ? "zh-CN" : "en";
applyLanguage(initialLang);

if (isWebPwa && "serviceWorker" in navigator && window.location.protocol !== "file:") {
  window.addEventListener("load", () => {
    void navigator.serviceWorker
      .register("./sw.js")
      .then((reg) => {
        void reg.update().catch(() => undefined);
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") void reg.update().catch(() => undefined);
        });
      })
      .catch(() => undefined);
  });
}

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
