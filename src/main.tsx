import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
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

try {
  const savedTheme = window.localStorage.getItem("mila:theme") === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = savedTheme;
  document.documentElement.dataset.platform = window.mila?.platform || "web";
} catch {
  document.documentElement.dataset.theme = "light";
}

applyLanguage(isChinese() ? "zh-CN" : "en");
createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
