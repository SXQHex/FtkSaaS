import { createHash } from "node:crypto";
import type { Page } from "@playwright/test";
import type {
  ContentTemplateView,
  DigitalDocumentContent,
  DocumentDirectoryDocument,
  DocumentDirectoryRequirement,
  DocumentDirectoryVersion,
  DocumentGate,
  DocumentManagementContent,
} from "@ftksaas/api-contracts";
import {
  completionUrl,
  metadata,
  mockCompletion,
  nativeMutation,
  nativePage,
  uid,
} from "./pro-completion-fixture.js";
import { studioIds as I } from "./studio-fixture.js";

export const documentsNow = "2026-11-04T11:20:00Z";
/** Hedef çizimdeki üyeler; satırlar üye adına göre dizilir. */
const members = [
  "Cem Demir",
  "Selin Aksoy",
  "Burak Kaya",
  "Merve Tan",
  "Onur Çelik",
  "Derya Sönmez",
  "Ece Mutlu",
  "Kerem Zorlu",
  "Nehir Gür",
  "Tolga Yıldız",
];
type Acceptance = "valid" | "outdated" | "missing";
interface TargetDocument {
  id: string;
  name: string;
  gates: DocumentGate[];
  /** Eskiden yeniye: yayın günü ve yeniden kabul kararı. */
  versions: [published: string, renewed: boolean][];
  exceptions: Partial<Record<string, Acceptance>>;
  text?: string;
  shared?: boolean;
  readOnly?: boolean;
}
const versionId = (document: number, version: number) => uid(700 + document * 10 + version);
const targetDocuments: TargetDocument[] = [
  {
    id: uid(601),
    name: "Kayıt ve katılım şartları",
    gates: ["sale", "reservation"],
    versions: [
      ["2026-06-02T09:00:00Z", true],
      ["2026-08-03T09:00:00Z", false],
      ["2026-10-12T09:00:00Z", true],
    ],
    exceptions: { "Onur Çelik": "outdated", "Kerem Zorlu": "missing" },
  },
  {
    id: uid(602),
    name: "Sağlık ve sorumluluk beyanı",
    gates: ["reservation"],
    versions: [
      ["2026-06-02T09:10:00Z", true],
      ["2026-09-01T09:00:00Z", true],
    ],
    exceptions: { "Burak Kaya": "outdated", "Ece Mutlu": "outdated", "Nehir Gür": "missing" },
  },
  {
    id: uid(603),
    name: "İptal ve telafi koşulları",
    gates: ["sale"],
    versions: [["2026-09-15T09:00:00Z", true]],
    exceptions: {},
  },
];
export const digitalDocument: TargetDocument = {
  id: uid(604),
  name: "Gizlilik bildirimi",
  gates: ["sale"],
  versions: [
    ["2026-06-02T09:20:00Z", true],
    ["2026-10-01T09:00:00Z", true],
  ],
  exceptions: {},
  text: "Kişisel verilerin yalnızca üyelik, rezervasyon ve ödeme işlemlerini yürütmek için işlenir. Verilerini istediğin zaman dışa aktarabilir ya da silinmesini isteyebilirsin.",
};
export const draftFile = { id: uid(610), name: "Atölye katılım şartları" };

function versionRows(document: TargetDocument): DocumentDirectoryVersion[] {
  const index = Number(document.id.slice(-1));
  return document.versions.map(([published_at, renewed], position) => ({
    version_id: versionId(index, position + 1),
    version: position + 1,
    version_label: `v${position + 1}`,
    published_at,
    effective_at: published_at,
    requirements: document.gates.map((gate) => ({
      gate,
      scope: { center_ids: [I.center] },
      renewed_acceptance: renewed,
    })),
  }));
}
const stateOf = (document: TargetDocument, name: string): Acceptance =>
  document.exceptions[name] ?? "valid";

function requirementRows(document: TargetDocument): DocumentDirectoryRequirement[] {
  const versions = versionRows(document);
  const required = versions.at(-1)!;
  const previous = versions.at(-2);
  return members.map((display_name, index) => {
    const status = stateOf(document, display_name);
    const evidence = status === "valid" ? required : status === "outdated" ? previous : undefined;
    return {
      key: `${document.id}:${index}`,
      kind: "requirement",
      person_id: uid(800 + index),
      display_name,
      context: {
        gate: document.gates[0]!,
        subject: { type: "reservations", id: uid(820 + index) },
      },
      document_id: document.id,
      required_version_id: required.version_id,
      accepted: status === "valid",
      status,
      evidence_id: evidence ? uid(840 + index) : null,
      evidence_version_id: evidence?.version_id ?? null,
      evidence_at: evidence?.published_at ?? null,
      evidence_matches_version: evidence ? evidence === required : null,
    };
  });
}

/** Dosya belgesinin güncel sürümü düz metin, eski sürümleri PDF'tir. */
function selectedContent(
  document: TargetDocument | undefined,
  version: string | null,
): DocumentManagementContent {
  const latest = !document || versionRows(document).at(-1)!.version_id === version;
  const body = Buffer.from(
    latest ? `Sentetik dosya metni ${document?.name ?? "taslak"}` : "%PDF-1.7",
  );
  const common = {
    file_id: version ?? draftFile.id,
    version_id: version,
    checksum: createHash("sha256").update(body).digest("hex"),
    bytes: body.byteLength,
    mime: latest ? ("text/plain" as const) : ("application/pdf" as const),
  };
  return document?.text
    ? {
        ...common,
        format: "digital",
        digital_content: {
          name: document.name,
          language: "tr",
          text: document.text,
          template_id: "document.text",
          template_version: "1",
        },
      }
    : { ...common, format: "file", encoding: "base64", data: body.toString("base64") };
}

function documentRow(document: TargetDocument): DocumentDirectoryDocument {
  const versions = versionRows(document);
  return {
    key: `document/${document.id}`,
    kind: "document",
    document_id: document.id,
    file_id: null,
    name: document.name,
    created_at: document.versions[0]![0],
    expires_at: null,
    state: "published",
    scope: document.shared ? "organization" : "center",
    ...(document.shared ? { document_type: "privacy_notice" as const } : {}),
    read_only: !!document.readOnly,
    latest_version: versions.at(-1)!,
    version_count: document.readOnly ? null : versions.length,
    required_members: members.length,
    pending_members: members.filter((name) => stateOf(document, name) !== "valid").length,
    acceptance_records: members.length,
  };
}
const draftRow: DocumentDirectoryDocument = {
  key: `file/${draftFile.id}`,
  kind: "unpublished_file",
  document_id: null,
  file_id: draftFile.id,
  name: draftFile.name,
  created_at: "2026-10-20T09:00:00Z",
  expires_at: null,
  state: "ready_unpublished",
  scope: "center",
  read_only: false,
  latest_version: null,
  version_count: 0,
  required_members: 0,
  pending_members: 0,
  acceptance_records: null,
};

/** Hedef çizimin belgeleri, üyeleri ve tarihleri, yayımlanmış yanıt biçiminde. */
export async function mockDocumentsTarget(
  page: Page,
  options: { digital?: boolean; shared?: boolean; readOnly?: boolean } = {},
) {
  const documents = [...targetDocuments, ...(options.digital ? [digitalDocument] : [])].map(
    (document) => ({
      ...document,
      versions: [...document.versions],
      // Dijital belge istenirse organizasyonun ortak belgesi olur.
      shared: !!options.shared && document === digitalDocument,
      readOnly: !!options.readOnly && document === digitalDocument,
    }),
  );
  const texts = new Map(
    documents.flatMap((document) => (document.text ? [[document.id, document.text] as const] : [])),
  );
  const preview = {
    id: uid(650),
    token: "synthetic",
    scope_hash: "synthetic",
    expires_at: "2026-11-04T11:34:35Z",
    dependencies: { versions: [] },
    blockers: [],
    effects: [],
  };
  let publishedDraft = false;
  let publication:
    | {
        document_id: string;
        file_id: string;
        version_label: string;
        scope: { kind: "center"; center_id: string };
        requirements: DocumentDirectoryVersion["requirements"];
      }
    | undefined;
  const pendingNames = (rows: typeof documents) =>
    members.filter((name) => rows.some((document) => stateOf(document, name) !== "valid"));
  const fixture = await mockCompletion(page, async ({ op, r, send }) => {
    if (op === "document_directory_get_v1") {
      const document = documents.find(({ id }) => id === r.document_id);
      const listed = r.scope === "organization" ? documents.filter((row) => row.shared) : documents;
      const items =
        r.view === "documents"
          ? [
              ...listed.map(documentRow),
              ...(publishedDraft || r.scope === "organization" ? [] : [draftRow]),
            ]
          : r.view === "versions"
            ? versionRows(document!)
            : requirementRows(document!).filter(
                (row) => r.acceptance_filter !== "pending" || !row.accepted,
              );
      await send({
        view: r.view,
        items,
        as_of: documentsNow,
        next_cursor: null,
        history_available: true,
        ...(r.content_selector
          ? {
              selected_content:
                "version_id" in r.content_selector
                  ? selectedContent(
                      documents.find((row) =>
                        versionRows(row).some(
                          ({ version_id }) =>
                            r.content_selector &&
                            "version_id" in r.content_selector &&
                            version_id === r.content_selector.version_id,
                        ),
                      ),
                      r.content_selector.version_id,
                    )
                  : selectedContent(undefined, null),
            }
          : {}),
        summary: {
          published_documents: listed.length,
          unpublished_files: publishedDraft || r.scope === "organization" ? 0 : 1,
          pending_members: pendingNames(listed).length,
          total_members: members.length,
          last_publication: listed
            .map((row) => row.versions.at(-1)![0])
            .sort()
            .at(-1)!,
          acceptance_records: 40,
        },
      });
    }
    if (op === "content_catalog_get_v1") {
      const document = documents.find(({ id }) => r.code === `document.${id}`);
      const text = document && texts.get(document.id);
      const versions = document ? versionRows(document) : [];
      const latest = versions.at(-1);
      const content: DigitalDocumentContent | undefined =
        document && text
          ? {
              name: document.name,
              language: "tr",
              text,
              template_id: "document.text",
              template_version: "1",
            }
          : undefined;
      const code = r.code;
      const rows: ContentTemplateView[] =
        content && code
          ? versions.map((version) => ({
              id: version.version_id,
              org_id: I.org,
              center_id: document?.shared ? null : I.center,
              scope_key: document?.shared ? `organization:${I.org}` : `center:${I.org}:${I.center}`,
              code,
              channel: "document" as const,
              language: "tr",
              version: 1,
              revision: 1,
              source_version: version.version_id,
              state: "published" as const,
              retired: false,
              invalidated: false,
              created_at: version.published_at,
              published_at: version.published_at,
              content:
                version === latest
                  ? content
                  : { ...content, text: `Sentetik eski metin ${version.version_label}` },
            }))
          : [];
      await send({ items: rows, as_of: documentsNow });
    }
    if (op === "document_publication_preview_v1")
      await send({
        preview,
        affected: Array.from({ length: 22 }, (_, index) => ({
          subject: { type: "reservations", id: uid(900 + index) },
          version: 1,
          person_id: uid(800 + (index % members.length)),
          center_id: I.center,
        })),
        preserves_reservations: true,
        // Ortak belgede sunucu bütün merkezlerin üyelerini sayar.
        ...(r.scope.kind === "organization" ? { pending_members: 34, active_members: 40 } : {}),
      });
    if (op === "preview_get_v1") await send(preview);
    if (op === "document_version_publish_v1") {
      const current = documents.find(({ id }) => id === r.document_id);
      const renewed = r.requirements.some((row) => row.renewed_acceptance);
      let fileId = draftFile.id;
      if (current) {
        current.versions.push([documentsNow, renewed]);
        fileId = versionRows(current).at(-1)!.version_id;
        // Yeniden kabul istenirse geçerli kabuller eski sürümde kalır.
        if (renewed)
          current.exceptions = Object.fromEntries(
            members.map((name) => [
              name,
              stateOf(current, name) === "missing" ? "missing" : "outdated",
            ]),
          );
        if (r.digital_content) texts.set(current.id, r.digital_content.text);
      } else {
        publishedDraft = true;
        documents.push({
          id: uid(605),
          name: draftFile.name,
          gates: r.requirements.map(({ gate }) => gate),
          shared: false,
          readOnly: false,
          versions: [[documentsNow, true]],
          exceptions: Object.fromEntries(members.map((name) => [name, "missing"])),
        });
      }
      publication = {
        document_id: current?.id ?? uid(605),
        file_id: fileId,
        version_label: r.version_label,
        scope: { kind: "center", center_id: I.center },
        requirements: r.requirements,
      };
      await send(nativeMutation(fileId));
    }
    if (op === "management_state_get_v1" && r.operation === "document_version_publish_v1")
      await send(
        nativePage([
          metadata(
            "document_version_publish_v1",
            "document_versions",
            publication!.file_id,
            publication!,
            1,
            "published",
          ),
        ]),
      );
  });
  await page.clock.setFixedTime(documentsNow);
  await page.goto(completionUrl("documents"));
  return fixture;
}
