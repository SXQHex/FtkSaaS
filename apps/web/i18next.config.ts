import { defineConfig } from "i18next-cli";

export default defineConfig({
  locales: ["tr"],
  extract: {
    input: ["src/**/*.{ts,tsx}"],
    output: "../../packages/i18n/locales/{{language}}/{{namespace}}.json",
    primaryLanguage: "tr",
    defaultNS: "common",
    removeUnusedKeys: false,
    sort: false,
    // Backend-only report headers are published by the shared catalog publisher.
    ignoreNamespaces: ["audit-export"],
    extractFromComments: false,
  },
  lint: {
    // Test fixture text is not a translation resource.
    ignore: ["src/**/*.test.{ts,tsx}", "src/**/*.spec.{ts,tsx}"],
    checkTranslationPlaceholders: "error",
  },
  types: {
    input: "../../packages/i18n/locales/tr/common.json",
    output: "src/i18n/generated/i18next.d.ts",
    resourcesFile: "src/i18n/generated/resources.d.ts",
    enableSelector: true,
  },
});
