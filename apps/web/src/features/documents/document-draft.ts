import { documentUploadFile, validDigitalDocumentText } from "./document-publication";
import type { DocumentDraft } from "./document-sheet";

export type DocumentFileProblem = "type" | "size" | "empty";

export function fileProblem(file: File): DocumentFileProblem | undefined {
  if (!["application/pdf", "text/plain"].includes(file.type)) return "type";
  if (!file.size) return "empty";
  return documentUploadFile.safeParse(file).success ? undefined : "size";
}

/** "atolye-sartlari.pdf" → "Atolye sartlari" */
export function documentNameFromFile(file: Pick<File, "name">) {
  const name = file.name
    .replace(/\.[^.]+$/, "")
    .replace(/[-_]+/g, " ")
    .trim();
  return name.charAt(0).toLocaleUpperCase("tr-TR") + name.slice(1);
}

export const validDocumentText = (value: string) =>
  value.trim().length >= 20 && validDigitalDocumentText(value);

export const isDocumentTextTooLong = (value: string) =>
  value.trim().length > 0 && !validDigitalDocumentText(value);

/** Etki yalnız ad, metin ya da dosya ve en az bir işlem belliyken istenebilir. */
export function publicationReady(draft: DocumentDraft, hasFile: boolean) {
  return (
    draft.name.trim().length > 0 &&
    draft.gates.length > 0 &&
    (draft.level === "center" || !!draft.type) &&
    (draft.format === "digital" ? validDocumentText(draft.digitalText) : hasFile)
  );
}

/** Sürüm etiketi sunucuda belge başına tektir; eski serbest etiketle çakışırsa ek alır. */
export function nextVersionLabel(version: number, used: string[]) {
  const label = `v${version}`;
  if (!used.includes(label)) return label;
  let suffix = 2;
  while (used.includes(`${label} (${suffix})`)) suffix++;
  return `${label} (${suffix})`;
}
