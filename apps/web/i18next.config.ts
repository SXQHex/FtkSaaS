import { defineConfig } from "i18next-cli";

const workspace = process.env.FTK_I18N_WORKSPACE;
if (!workspace)
  throw Error("Run pnpm i18n:extract, i18n:types, or i18n:check to compose the locale.");

export default defineConfig({
  locales: ["tr"],
  extract: {
    input: ["src/**/*.{ts,tsx}"],
    output: `${workspace}/{{language}}/{{namespace}}.json`,
    primaryLanguage: "tr",
    defaultNS: "common",
    removeUnusedKeys: false,
    sort: false,
    extractFromComments: false,
  },
  lint: {
    // Test fixture text is not a translation resource.
    ignore: ["src/**/*.test.{ts,tsx}", "src/**/*.spec.{ts,tsx}"],
    checkTranslationPlaceholders: "error",
  },
  types: {
    input: `${workspace}/tr/common.json`,
    output: "src/i18n/generated/i18next.d.ts",
    resourcesFile: "src/i18n/generated/resources.d.ts",
    enableSelector: true,
  },
});
