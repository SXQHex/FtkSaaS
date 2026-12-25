import type { DocumentDirectoryRequirement } from "@ftksaas/api-contracts";
import type { AccountReadContext, ClientScope } from "../../lib/scoped-backend";
import { readDocumentDirectory, type DocumentSource } from "./document-directory";

/** Belge kimliğinden sonraki sayfa imlecine; bitmiş belge listede yer almaz. */
export type AcceptanceCursors = Record<string, string>;
export interface AcceptancePage {
  items: DocumentDirectoryRequirement[];
  next: AcceptanceCursors | null;
}

export type DocumentAcceptance = {
  id: string;
  personId: string;
  name: string;
  documentId: string;
  requiredVersionId: string;
} & ({ state: "accepted" | "pending" } | { state: "old"; evidenceVersionId: string | null });

/** Dizin kabulleri yalnız tek belge için verir; yayındaki belgeler birlikte okunur. */
export async function readDocumentAcceptances(
  scope: ClientScope,
  documents: Pick<DocumentSource, "document_id" | "level">[],
  filter: "pending" | "all",
  cursors?: AcceptanceCursors,
  context?: AccountReadContext,
): Promise<AcceptancePage> {
  const pages = await Promise.all(
    documents.flatMap(({ document_id: documentId, level }) => {
      if (!documentId || (cursors && !cursors[documentId])) return [];
      return [
        readDocumentDirectory(
          scope,
          {
            view: "acceptances",
            level,
            documentId,
            filter,
            cursor: cursors?.[documentId],
            limit: 100,
          },
          context,
        ).then((page) => ({ documentId, page })),
      ];
    }),
  );
  const next = Object.fromEntries(
    pages.flatMap(({ documentId, page }) =>
      page.next_cursor ? [[documentId, page.next_cursor] as const] : [],
    ),
  );
  return {
    items: pages.flatMap(({ page }) =>
      page.items.filter(
        (row): row is DocumentDirectoryRequirement => "kind" in row && row.kind === "requirement",
      ),
    ),
    next: Object.keys(next).length ? next : null,
  };
}

const order = { accepted: 0, old: 1, pending: 2 } as const;

/**
 * Aynı üyenin aynı belgeyi isteyen birden çok işlemi olabilir. Üye ve belge başına tek satır
 * kalır ve en eksik durum yazılır; satırlar üye adına, sonra belge sırasına göre dizilir.
 */
export function groupAcceptances(
  items: DocumentDirectoryRequirement[],
  documentIds: string[],
): DocumentAcceptance[] {
  const rows = new Map<string, DocumentAcceptance>();
  for (const item of items) {
    const id = `${item.person_id}:${item.document_id}`;
    const base = {
      id,
      personId: item.person_id,
      name: item.display_name,
      documentId: item.document_id,
      requiredVersionId: item.required_version_id,
    };
    // Gereken sürümün başka bir işlem için verilmiş kabulü eski sürüm sayılmaz.
    const row: DocumentAcceptance = item.accepted
      ? { ...base, state: "accepted" }
      : item.status === "outdated" && item.evidence_matches_version !== true
        ? { ...base, state: "old", evidenceVersionId: item.evidence_version_id }
        : { ...base, state: "pending" };
    const current = rows.get(id);
    if (!current || order[row.state] > order[current.state]) rows.set(id, row);
  }
  const position = new Map(documentIds.map((id, index) => [id, index]));
  return [...rows.values()].sort(
    (a, b) =>
      a.name.localeCompare(b.name, "tr") ||
      a.personId.localeCompare(b.personId) ||
      (position.get(a.documentId) ?? 0) - (position.get(b.documentId) ?? 0),
  );
}
