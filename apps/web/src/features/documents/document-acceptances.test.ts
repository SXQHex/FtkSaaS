import { beforeEach, expect, it, vi } from "vitest";
import type { DocumentDirectoryRequirement } from "@ftksaas/api-contracts";
import { groupAcceptances, readDocumentAcceptances } from "./document-acceptances";

const read = vi.hoisted(() => vi.fn());
vi.mock("./document-directory", () => ({ readDocumentDirectory: read }));
const scope = { accountId: "account", orgId: "org", centerId: "center" };
const row = (
  person: string,
  document: string,
  status: DocumentDirectoryRequirement["status"],
  extra: Partial<DocumentDirectoryRequirement> = {},
): DocumentDirectoryRequirement => ({
  key: `${person}:${document}:${status}`,
  kind: "requirement",
  person_id: person,
  display_name: person,
  context: { gate: "sale", subject: { type: "sales", id: "sale" } },
  document_id: document,
  required_version_id: `${document}-current`,
  accepted: status === "valid",
  status,
  evidence_id: null,
  evidence_version_id: status === "outdated" ? `${document}-old` : null,
  evidence_at: null,
  evidence_matches_version: null,
  ...extra,
});
beforeEach(() => {
  read.mockReset();
});

it("reads each published document in its own scope and continues only unfinished ones", async () => {
  read.mockImplementation(async (_scope, { documentId, cursor }) => ({
    items: [row(cursor ? "Zeynep" : "Ali", documentId, "missing"), { kind: "history" }],
    next_cursor: documentId === "a" && !cursor ? "a-2" : null,
  }));
  const documents = [
    { document_id: "a", level: "center" as const },
    { document_id: "b", level: "organization" as const },
  ];
  const first = await readDocumentAcceptances(scope, documents, "pending");
  expect(first.items).toHaveLength(2);
  expect(first.next).toEqual({ a: "a-2" });
  expect(read.mock.calls.map(([, input]) => [input.documentId, input.level, input.filter])).toEqual(
    [
      ["a", "center", "pending"],
      ["b", "organization", "pending"],
    ],
  );
  const second = await readDocumentAcceptances(scope, documents, "pending", first.next!);
  expect(read).toHaveBeenCalledTimes(3);
  expect(second.items.map((item) => item.person_id)).toEqual(["Zeynep"]);
  expect(second.next).toBeNull();
});

it("fails the whole list when one document cannot be read", async () => {
  read.mockResolvedValueOnce({ items: [], next_cursor: null }).mockRejectedValueOnce(Error("DOWN"));
  await expect(
    readDocumentAcceptances(
      scope,
      [
        { document_id: "a", level: "center" },
        { document_id: "b", level: "center" },
      ],
      "all",
    ),
  ).rejects.toThrow("DOWN");
});

it("keeps one row per member and document with the least complete state", () => {
  const rows = groupAcceptances(
    [
      row("Şule", "b", "valid"),
      row("Şule", "a", "valid"),
      row("Şule", "a", "outdated"),
      row("Çınar", "a", "outdated"),
      row("Çınar", "a", "missing"),
      row("Ali", "a", "valid"),
      // Gereken sürüm başka bir işlem için kabul edilmiş.
      row("Can", "a", "outdated", { evidence_matches_version: true }),
    ],
    ["b", "a"],
  );
  expect(rows.map(({ name, documentId, state }) => [name, documentId, state])).toEqual([
    ["Ali", "a", "accepted"],
    ["Can", "a", "pending"],
    ["Çınar", "a", "pending"],
    ["Şule", "b", "accepted"],
    ["Şule", "a", "old"],
  ]);
  expect(rows.at(-1)).toMatchObject({ evidenceVersionId: "a-old", requiredVersionId: "a-current" });
});
