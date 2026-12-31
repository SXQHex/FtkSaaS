import { expect, it, vi } from "vitest";
import { sha256Hex } from "../../lib/document-upload";
import { readDocumentContent } from "./document-content";
const call = vi.hoisted(() => vi.fn());
vi.mock("../../lib/scoped-backend", () => ({ scopedBackend: async () => ({ call }) }));
const id = (n: number) => `019ab7b0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const scope = { accountId: id(1), orgId: id(2), centerId: id(3) };

it("returns only the requested content whose bytes match the server checksum", async () => {
  const bytes = new TextEncoder().encode("Sentetik metin");
  const content = {
    file_id: id(5),
    version_id: id(4),
    checksum: await sha256Hex(bytes),
    bytes: bytes.byteLength,
    mime: "text/plain",
    format: "file",
    encoding: "base64",
    data: btoa("Sentetik metin"),
  };
  const read = (selected: object | undefined, version = id(4)) => {
    call.mockResolvedValue({ selected_content: selected });
    return readDocumentContent(scope, "center", { version_id: version });
  };
  await expect(read(content)).resolves.toEqual({ text: "Sentetik metin" });
  expect(call.mock.calls[0]![1]).toMatchObject({
    scope: "center",
    content_selector: { version_id: id(4) },
  });
  for (const wrong of [undefined, { ...content, data: btoa("Başka".slice(0, 2)) }])
    await expect(read(wrong)).rejects.toThrow("DOCUMENT_CONTENT_UNAVAILABLE");
  await expect(read(content, id(9))).rejects.toThrow("DOCUMENT_CONTENT_UNAVAILABLE");
});
