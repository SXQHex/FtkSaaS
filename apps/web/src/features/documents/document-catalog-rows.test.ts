import { expect, it } from "vitest";
import type { ContentTemplateView } from "@ftksaas/api-contracts";
import {
  catalogEntries,
  catalogState,
  nextTranslationVersion,
  otherLanguage,
  shortContentCode,
} from "./document-catalog-rows";
import type { DocumentSource } from "./document-directory";

const code = "document.019ab7b0-0000-7000-8000-000000000604";
const template = (id: string, extra: Partial<ContentTemplateView> = {}): ContentTemplateView => ({
  id,
  org_id: "org",
  center_id: "center",
  scope_key: "center:org:center",
  code,
  channel: "document",
  language: "en",
  version: 1,
  revision: 1,
  source_version: "current",
  state: "published",
  retired: false,
  invalidated: false,
  created_at: "2026-11-01T00:00:00Z",
  published_at: "2026-11-01T00:00:00Z",
  content: {
    name: `Metin ${id}`,
    language: "en",
    text: "Sentetik metin",
    template_id: "document.text",
    template_version: "1",
  },
  ...extra,
});
const document = {
  key: "document",
  name: "Sentetik belge",
  version_count: 3,
  latest_version: { version_id: "current", version: 3 },
} as DocumentSource;
const source = template("current", { language: "tr" });

it("lists the current text with the document version and its newest translation", () => {
  const rows = [
    template("old", { language: "tr", source_version: "old" }),
    source,
    template("en-1"),
    template("en-2", { version: 2, state: "draft" }),
    template("en-old", { version: 9, source_version: "old" }),
  ];
  expect(
    catalogEntries(document, rows).map((entry) => [
      entry.id,
      entry.source,
      entry.revision,
      entry.code,
    ]),
  ).toEqual([
    ["current", true, 3, "document.00000604"],
    ["en-2", false, 2, "document.00000604"],
  ]);
});

it("shows no catalog row for a file document", () => {
  expect(catalogEntries(document, [])).toEqual([]);
  expect(catalogEntries(document, [template("en-1")])).toEqual([]);
});

it("reports the most restrictive state and the next translation", () => {
  expect(catalogState(source)).toBe("published");
  expect(catalogState(template("a", { state: "draft" }))).toBe("draft");
  expect(catalogState(template("a", { retired: true }))).toBe("retired");
  expect(catalogState(template("a", { retired: true, invalidated: true }))).toBe("invalidated");
  expect(otherLanguage([source])).toBe("en");
  expect(otherLanguage([source, template("en-1")])).toBeUndefined();
  expect(nextTranslationVersion([source, template("en-1")], "current", "en")).toBe(2);
  expect(nextTranslationVersion([source], "current", "en")).toBe(1);
  expect(shortContentCode("member.privacy")).toBe("member.privacy");
});
