import i18next from "i18next";

export const defaultLanguage = "tr";
export const i18n = i18next.createInstance();

export function displayLocale() {
  return i18n.resolvedLanguage ?? i18n.language ?? defaultLanguage;
}
