import type { ContentTemplateView } from "@ftksaas/api-contracts";
import { currentVersion, type DocumentSource } from "./document-directory";

const languages = ["tr", "en"] as const;
export type CatalogLanguage = (typeof languages)[number];
export type CatalogState = "published" | "draft" | "retired" | "invalidated";

export interface CatalogEntry {
  id: string;
  document: DocumentSource;
  row: ContentTemplateView;
  /** Belgenin üyeye kabul ettirilen asıl metni; `false` ise onun çevirisidir. */
  source: boolean;
  name: string;
  code: string;
  revision: number;
}

export const isCatalogLanguage = (value: string): value is CatalogLanguage =>
  languages.some((language) => language === value);

export function catalogState(row: ContentTemplateView): CatalogState {
  if (row.invalidated) return "invalidated";
  if (row.retired) return "retired";
  return row.state === "draft" ? "draft" : "published";
}

/** Belgenin yayındaki sürümüne ait asıl metin; dosya belgesinde yoktur. */
export function catalogSource(document: DocumentSource, rows: ContentTemplateView[]) {
  const latest = document.latest_version?.version_id;
  return rows.find((row) => row.id === latest && row.source_version === latest);
}

/** Tam kod belge kimliğini taşır; listede kısa hali yazılır. */
export const shortContentCode = (code: string) =>
  code.replace(/^document\.[0-9a-f-]*([0-9a-f]{8})$/i, "document.$1");

/**
 * Her dijital belge tek satırdır; revizyonu belgenin sürüm numarasıdır. Çevirisi varsa
 * yalnız güncel sürüme ait en yeni çeviri kendi revizyonuyla ayrı satır olur.
 */
export function catalogEntries(
  document: DocumentSource,
  rows: ContentTemplateView[],
): CatalogEntry[] {
  const source = catalogSource(document, rows);
  if (!source) return [];
  const translations = new Map<string, ContentTemplateView>();
  for (const row of rows) {
    if (row.source_version !== source.source_version || row.language === source.language) continue;
    const current = translations.get(row.language);
    if (!current || row.version > current.version) translations.set(row.language, row);
  }
  return [source, ...translations.values()].map((row) => ({
    id: row.id,
    document,
    row,
    source: row === source,
    name: "name" in row.content && row.content.name ? row.content.name : document.name,
    code: shortContentCode(row.code),
    revision: row === source ? (currentVersion(document) ?? row.version) : row.version,
  }));
}

export const otherLanguage = (rows: ContentTemplateView[]) =>
  languages.find((language) => !rows.some((row) => row.language === language));

export function nextTranslationVersion(
  rows: ContentTemplateView[],
  sourceId: string,
  language: string,
) {
  return (
    1 +
    rows.reduce(
      (max, row) =>
        row.source_version === sourceId && row.language === language
          ? Math.max(max, row.version)
          : max,
      0,
    )
  );
}
