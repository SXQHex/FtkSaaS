import { v7 as uuidv7 } from "uuid";
import { sha256Hex } from "../../lib/document-upload";
import { scopedBackend, type AccountReadContext, type ClientScope } from "../../lib/scoped-backend";
import { fileBody, type DocumentBodyContent } from "../member-documents/member-documents";

export type DocumentContentSelector = { version_id: string } | { draft_file_id: string };

/** Seçilen sürümün ya da yükleyenin kendi taslağının içeriği; kabul kaydı oluşturmaz. */
export async function readDocumentContent(
  scope: ClientScope,
  level: "center" | "organization",
  selector: DocumentContentSelector,
  context?: AccountReadContext,
): Promise<DocumentBodyContent> {
  const backend = await scopedBackend(scope, undefined, context);
  const { selected_content: content } = await backend.call("document_directory_get_v1", {
    client_api_version: 1,
    request_id: uuidv7(),
    org_id: scope.orgId,
    center_id: scope.centerId,
    view: "documents",
    scope: level,
    content_selector: selector,
    page: { limit: 1 },
  });
  if (
    !content ||
    ("version_id" in selector
      ? content.version_id !== selector.version_id
      : content.file_id !== selector.draft_file_id)
  )
    throw Error("DOCUMENT_CONTENT_UNAVAILABLE");
  if (content.format === "digital")
    return { text: content.digital_content.text, language: content.digital_content.language };
  const { bytes, body } = fileBody(content);
  if (bytes.byteLength !== content.bytes || (await sha256Hex(bytes)) !== content.checksum)
    throw Error("DOCUMENT_CONTENT_UNAVAILABLE");
  return body;
}
