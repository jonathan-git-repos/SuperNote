export type Language = "en" | "zh-CN";

let language: Language = typeof window !== "undefined" && window.mila?.language === "zh-CN" ? "zh-CN" : "en";

export function applyLanguage(next: Language) {
  language = next;
  if (typeof document !== "undefined") document.documentElement.lang = next;
}

export const isChinese = () => language === "zh-CN";
export const tr = (english: string, chinese: string) => isChinese() ? chinese : english;
