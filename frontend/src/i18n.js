import de from "./locales/de.js";
import en from "./locales/en.js";

const catalogs = { de, en };

function lookup(table, key) {
  return key.split(".").reduce((value, part) => (value == null ? value : value[part]), table);
}

export function detectLocale(languages = globalThis.navigator?.languages, language = globalThis.navigator?.language) {
  const list = languages?.length ? languages : [language || "en"];
  const primary = String(list[0] || "en").toLowerCase();
  return primary === "de" || primary.startsWith("de-") ? "de" : "en";
}

export const locale = detectLocale();

export function t(key, vars) {
  const text = lookup(catalogs[locale], key) ?? lookup(en, key) ?? key;
  if (!vars) return text;
  return String(text).replace(/\{(\w+)\}/g, (_, name) => (vars[name] == null ? "" : String(vars[name])));
}

export function applyDocumentLocale() {
  if (typeof document === "undefined") return;
  document.documentElement.lang = locale;
}
