import { initReactI18next } from "react-i18next";
import common from "@ftksaas/i18n/locales/tr/common.json";
import { defaultLanguage, i18n } from "./instance";

export { i18n };

await i18n.use(initReactI18next).init({
  lng: defaultLanguage,
  fallbackLng: defaultLanguage,
  supportedLngs: ["tr"],
  defaultNS: "common",
  ns: ["common"],
  resources: {
    tr: { common },
  },
  initAsync: false,
  interpolation: {
    escapeValue: false,
  },
});
