import frontend from "../locales/tr/common.json" with { type: "json" };
import shared from "@ftksaas/i18n/locales/tr/common.json" with { type: "json" };
import { mergeLocale } from "./locale.ts";

export default mergeLocale(frontend, shared);
